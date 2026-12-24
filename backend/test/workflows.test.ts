import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const repoRoot = process.cwd().endsWith(`${path.sep}backend`)
  ? path.resolve(process.cwd(), '..')
  : process.cwd();

function readRepoFile(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

const RELEASE_TOOLS_SHA = 'bfd9d14bb12907b74bceaa28b7c0382fb3549ea6';

test('TestFlight uploads through the pinned shared release engine', () => {
  const workflow = readRepoFile('.github/workflows/testflight.yml');
  const policy = JSON.parse(readRepoFile('.github/scripts/release-policy.json'));
  const build = workflow.split('\n  build:\n')[1];
  assert.ok(build, 'TestFlight build job must exist');

  const prepare = build.indexOf(`uses: jimgreco/release-tools/ios/prepare@${RELEASE_TOOLS_SHA}`);
  const upload = build.indexOf(`uses: jimgreco/release-tools/ios/upload@${RELEASE_TOOLS_SHA}`);
  const cleanup = build.indexOf(`uses: jimgreco/release-tools/ios/cleanup@${RELEASE_TOOLS_SHA}`);
  assert.ok(prepare >= 0 && prepare < upload && upload < cleanup, 'prepare, upload and cleanup must run in order');
  assert.match(build.slice(cleanup), /if: always\(\)/);
  assert.match(build, /policy: \.github\/scripts\/release-policy\.json/);
  assert.match(build, /APP_STORE_PROFILE=@PROFILE_UUID:app@/);
  assert.doesNotMatch(build, /altool|xcodebuild archive|\.github\/scripts\/verify-release\.py/);
  assert.equal(policy.bundleId, 'com.jimgreco.stufftracker');
  assert.equal(policy.buildAudience, undefined, 'APP_STORE_ELIGIBLE is the engine default');
});

test('Release workflow is the standard release-tools template', () => {
  const workflow = readRepoFile('.github/workflows/release.yml');
  const manifest = JSON.parse(readRepoFile('.github/release/server.json'));

  assert.match(workflow, /^on:\n  pull_request:\n  push:\n    branches: \[main\]\n  workflow_dispatch:\n/m);
  assert.match(workflow, /\n  verify:\n    uses: \.\/\.github\/workflows\/verify\.yml\n/);
  assert.match(workflow, /\n  ios:\n    needs: verify\n[\s\S]*uses: \.\/\.github\/workflows\/testflight\.yml/);
  assert.ok(workflow.includes(`uses: jimgreco/release-tools/.github/workflows/server-release.yml@${RELEASE_TOOLS_SHA}`));
  assert.ok(workflow.includes(`tools_ref: ${RELEASE_TOOLS_SHA}`));
  assert.doesNotMatch(workflow, /rsync|docker-compose up|run_deploy|run_backend|notify-failure/);
  assert.equal(manifest.image, 'ghcr.io/jimgreco/stuff_tracker');
  assert.deepEqual(Object.keys(manifest.services), ['stuff']);
  assert.equal(manifest.migrate, undefined, 'the container migrates on start');
});

test('Verify and TestFlight are called workflows; only pull requests run iOS tests', () => {
  const verify = readRepoFile('.github/workflows/verify.yml');
  const testflight = readRepoFile('.github/workflows/testflight.yml');

  for (const workflow of [verify, testflight]) {
    assert.match(workflow, /^on:\n  workflow_call:\n\n/m);
    assert.doesNotMatch(workflow, /^  (pull_request|push|workflow_dispatch|schedule):/m);
    assert.doesNotMatch(workflow, /steps\.changes|run_tests|run_build|run_backend/);
  }
  // iOS tests run on pull requests, unless no changed file can affect the app. Runs on
  // main skip them so a release never waits for a Mac: they passed in the pull request.
  assert.match(verify, /\n          ios=false\n          if \[ "\$GITHUB_EVENT_NAME" = pull_request \]; then\n            ios=true\n/);
  assert.equal((verify.match(/ios=false/g) || []).length, 2);
  assert.doesNotMatch(testflight, /pull_request|needs\.changes/);
  assert.match(verify, /\n  verify:\n    runs-on: ubuntu-latest\n/);
  assert.match(verify, /\n  test:\n    needs: changes\n(?:    #.*\n)*    if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.ios != 'false' \}\}\n    runs-on: xcode-27\n/);
  assert.match(verify, /npm audit --omit=dev/);
  assert.match(verify, /-scheme StuffTracker[\s\S]*\n            test\n/);
  assert.doesNotMatch(testflight, /\n  test:\n|xcodebuild/);
});

test('Verify workflow installs a missing matching iOS simulator runtime before testing', () => {
  const workflow = readRepoFile('.github/workflows/verify.yml');

  assert.ok(workflow.includes('simulator_sdk_version=$(xcrun --sdk iphonesimulator --show-sdk-version)'));
  assert.ok(workflow.includes('if ! xcrun simctl list runtimes | grep -q "iOS $simulator_sdk_version"; then'));
  assert.ok(workflow.includes('sudo xcodebuild -downloadPlatform iOS'));
});

test('iOS tests and TestFlight uploads build with Xcode 27', () => {
  const verifyWorkflow = readRepoFile('.github/workflows/verify.yml');
  const testflightWorkflow = readRepoFile('.github/workflows/testflight.yml');

  for (const workflow of [verifyWorkflow, testflightWorkflow]) {
    assert.match(workflow, /runs-on: xcode-27\n/);
    assert.doesNotMatch(workflow, /macos-latest/);
  }
  assert.ok(verifyWorkflow.includes("xcodebuild -version | grep '^Xcode 27'"));
  assert.ok(testflightWorkflow.includes('xcode-candidates: /Applications/Xcode.app\n'));
});

test('Verify workflow uses a simulator runtime matching the selected Xcode SDK', () => {
  const workflow = readRepoFile('.github/workflows/verify.yml');

  assert.match(workflow, /xcrun --sdk iphonesimulator --show-sdk-version/);
  assert.match(workflow, /SIMULATOR_SDK_VERSION/);
  assert.match(workflow, /matching = runtimes\.select/);
});

test('App Store screenshots workflow uses Ruby compatible with locked fastlane gems', () => {
  const workflow = readRepoFile('.github/workflows/app-store-screenshots.yml');

  assert.match(workflow, /ruby-version: "3\.1"/);
});

test('App Store screenshots workflow uploads to App Store Connect by default', () => {
  const workflow = readRepoFile('.github/workflows/app-store-screenshots.yml');

  assert.match(workflow, /upload_to_app_store:[\s\S]*default: "true"/);
  assert.match(workflow, /default: "iPhone 17 Pro Max,iPad Pro 13-inch \(M5\)"/);
  assert.match(workflow, /bundle exec fastlane ios upload_screenshots/);
  assert.match(workflow, /APP_STORE_CONNECT_KEY_ID/);
  assert.match(workflow, /APP_STORE_CONNECT_ISSUER_ID/);
  assert.match(workflow, /APP_STORE_CONNECT_API_KEY/);
});

test('App Store metadata workflow uploads editable metadata through fastlane', () => {
  const workflow = readRepoFile('.github/workflows/app-store-metadata.yml');
  const fastfile = readRepoFile('fastlane/Fastfile');
  const description = readRepoFile('fastlane/metadata/en-US/description.txt');

  assert.match(workflow, /bundle exec fastlane ios upload_metadata/);
  assert.match(workflow, /APP_STORE_CONNECT_KEY_ID/);
  assert.match(workflow, /APP_STORE_CONNECT_ISSUER_ID/);
  assert.match(workflow, /APP_STORE_CONNECT_API_KEY/);
  assert.match(fastfile, /lane :upload_metadata/);
  assert.match(fastfile, /metadata_path: METADATA_PATH/);
  assert.match(fastfile, /app_rating_config_path: APP_RATING_CONFIG_PATH/);
  assert.match(fastfile, /module ::Deliver/);
  assert.match(fastfile, /cubbylog_original_review_attachment_file/);
  assert.match(fastfile, /return unless options\[:app_review_attachment_file\]/);
  assert.match(fastfile, /skip_binary_upload: true/);
  assert.match(fastfile, /skip_screenshots: true/);
  assert.match(
    description,
    /Terms of Use \(EULA\): https:\/\/www\.apple\.com\/legal\/internet-services\/itunes\/dev\/stdeula\//,
  );
});

test('App Store subscription price workflow updates the yearly Pro product', () => {
  const workflow = readRepoFile('.github/workflows/app-store-subscription-price.yml');
  const priceScript = readRepoFile('fastlane/scripts/update_subscription_price.rb');
  const appStore = readRepoFile('backend/src/lib/appStore.ts');
  const subscriptionStore = readRepoFile('ios/StuffTracker/Stores/SubscriptionStore.swift');

  assert.match(workflow, /default: com\.jimgreco\.stufftracker\.pro\.yearly/);
  assert.match(workflow, /default: "9\.99"/);
  assert.match(workflow, /bundle exec ruby fastlane\/scripts\/update_subscription_price\.rb/);
  assert.match(workflow, /APP_STORE_CONNECT_KEY_ID/);
  assert.match(workflow, /APP_STORE_CONNECT_ISSUER_ID/);
  assert.match(workflow, /APP_STORE_CONNECT_API_KEY/);
  assert.match(priceScript, /SUBSCRIPTION_PRODUCT_ID/);
  assert.match(priceScript, /TARGET_CUSTOMER_PRICE/);
  assert.match(priceScript, /Base64\.urlsafe_decode64/);
  assert.match(priceScript, /\/v1\/subscriptions\/#\{subscription_id\}\/pricePoints/);
  assert.match(priceScript, /\/v1\/subscriptionPrices/);
  assert.match(appStore, /com\.jimgreco\.stufftracker\.pro\.monthly/);
  assert.match(appStore, /com\.jimgreco\.stufftracker\.pro\.yearly/);
  assert.match(subscriptionStore, /com\.jimgreco\.stufftracker\.pro\.monthly/);
  assert.match(subscriptionStore, /com\.jimgreco\.stufftracker\.pro\.yearly/);
});

test('App Store subscription review workflow completes and verifies both Pro products', () => {
  const workflow = readRepoFile('.github/workflows/app-store-subscription-review.yml');
  const reviewScript = readRepoFile('fastlane/scripts/configure_subscription_review.rb');
  const captureScript = readRepoFile('fastlane/scripts/capture_subscription_review_screenshot.sh');
  const reviewMetadata = JSON.parse(readRepoFile('fastlane/subscriptions/review_metadata.json'));
  const reviewScreenshot = readFileSync(
    path.join(repoRoot, 'fastlane/review_assets/subscription-review.png'),
  );
  const app = readRepoFile('ios/StuffTracker/StuffTrackerApp.swift');
  const account = readRepoFile('ios/StuffTracker/Views/Auth/AccountView.swift');

  assert.match(workflow, /bundle exec ruby fastlane\/scripts\/configure_subscription_review\.rb/);
  assert.match(workflow, /SUBSCRIPTION_PRODUCT_ID: com\.jimgreco\.stufftracker\.pro\.monthly/);
  assert.match(workflow, /TARGET_CUSTOMER_PRICE: "2\.99"/);
  assert.match(workflow, /VERIFY_ONLY: "true"/);
  assert.match(reviewScript, /\/v1\/subscriptionGroupLocalizations/);
  assert.match(reviewScript, /\/v1\/subscriptionLocalizations/);
  assert.match(reviewScript, /\/v1\/subscriptionAvailabilities/);
  assert.match(reviewScript, /\/v1\/subscriptionAppStoreReviewScreenshots/);
  assert.match(reviewScript, /sourceFileChecksum: Digest::MD5\.hexdigest\(bytes\)/);
  assert.match(captureScript, /--subscription-review-screenshot/);
  assert.match(app, /SubscriptionReviewScreenshotView/);
  assert.ok(account.includes('Text("Subscribe \\(plan.name)")'));
  assert.match(account, /Link\("Privacy Policy", destination: SubscriptionLegalLinks\.privacyPolicy\)/);
  assert.match(account, /Link\("Terms of Use", destination: SubscriptionLegalLinks\.termsOfUse\)/);
  assert.equal(reviewScreenshot.subarray(1, 4).toString(), 'PNG');
  assert.equal(reviewScreenshot.readUInt32BE(16), 1320);
  assert.equal(reviewScreenshot.readUInt32BE(20), 2868);
  assert.deepEqual(
    reviewMetadata.products.map((product: { productId: string }) => product.productId),
    [
      'com.jimgreco.stufftracker.pro.monthly',
      'com.jimgreco.stufftracker.pro.yearly',
    ],
  );
  for (const product of reviewMetadata.products) {
    assert.ok(product.displayName.length <= 30);
    assert.ok(product.description.length <= 45);
    assert.ok(account.includes(product.displayName));
    assert.ok(account.includes(product.description));
    assert.ok(account.includes(`price: "$${product.customerPrice}"`));
  }
});

test('App Store metadata copy stays within key App Store limits', () => {
  const subtitle = readRepoFile('fastlane/metadata/en-US/subtitle.txt').trim();
  const promotionalText = readRepoFile('fastlane/metadata/en-US/promotional_text.txt').trim();
  const keywords = readRepoFile('fastlane/metadata/en-US/keywords.txt').trim();
  const supportUrl = readRepoFile('fastlane/metadata/en-US/support_url.txt').trim();
  const privacyUrl = readRepoFile('fastlane/metadata/en-US/privacy_url.txt').trim();
  const primaryCategory = readRepoFile('fastlane/metadata/primary_category.txt').trim();
  const secondaryCategory = readRepoFile('fastlane/metadata/secondary_category.txt').trim();

  assert.equal(readRepoFile('fastlane/metadata/en-US/name.txt').trim(), 'CubbyLog');
  assert.ok(subtitle.length <= 30);
  assert.ok(promotionalText.length <= 170);
  assert.ok(keywords.length <= 100);
  assert.equal(supportUrl, 'https://cubbylog.com/support.html');
  assert.equal(privacyUrl, 'https://cubbylog.com/privacy.html');
  assert.equal(primaryCategory, 'PRODUCTIVITY');
  assert.equal(secondaryCategory, 'UTILITIES');
  assert.doesNotThrow(() => JSON.parse(readRepoFile('fastlane/metadata/app_rating_config.json')));
});

test('Fastlane frames App Store screenshots with marketing copy after capture', () => {
  const fastfile = readRepoFile('fastlane/Fastfile');
  const frameScript = readRepoFile('fastlane/scripts/frame_screenshots.swift');

  assert.match(fastfile, /SCREENSHOT_FRAME_SCRIPT/);
  assert.match(fastfile, /sh\("xcrun", "swift", SCREENSHOT_FRAME_SCRIPT, SCREENSHOT_OUTPUT_PATH\)/);
  assert.match(frameScript, /A map for\\nyour stuff/);
  assert.match(frameScript, /Keep essentials\\nclose/);
  assert.match(frameScript, /Search your\\nwhole home/);
  assert.match(frameScript, /Save the details\\nthat matter/);
});

test('Fastlane validates four framed screenshots for each generated device before upload', () => {
  const fastfile = readRepoFile('fastlane/Fastfile');
  const snapfile = readRepoFile('fastlane/Snapfile');

  assert.match(fastfile, /EXPECTED_SCREENSHOT_IDS = \[/);
  assert.match(fastfile, /validate_screenshot_upload_set/);
  assert.match(fastfile, /File\.join\(SCREENSHOT_OUTPUT_PATH, "\*\*", "\*.\{jpg,jpeg,png\}"\)/);
  assert.match(fastfile, /screenshots_by_device/);
  assert.match(fastfile, /TARGET_SCREENSHOT_DISPLAY_TYPES/);
  assert.match(fastfile, /screenshot_ids\.sort == EXPECTED_SCREENSHOT_IDS/);
  assert.match(fastfile, /iPad Pro 13-inch \(M5\)/);
  assert.match(snapfile, /iPhone 17 Pro Max,iPad Pro 13-inch \(M5\)/);
});

test('Fastlane uploads App Store screenshots once per target display type', () => {
  const fastfile = readRepoFile('fastlane/Fastfile');
  const uploadScreenshotsLane = fastfile.match(/lane :upload_screenshots do[\s\S]*?\n  end/)?.[0] ?? '';

  assert.doesNotMatch(uploadScreenshotsLane, /upload_to_app_store\(/);
  assert.match(fastfile, /replace_app_store_screenshot_set/);
  assert.match(fastfile, /set\.delete!/);
  assert.match(fastfile, /upload_screenshot\([\s\S]*wait_for_processing: true/);
  assert.match(fastfile, /reorder_screenshots\(app_screenshot_ids: uploaded_ids\)/);
});
