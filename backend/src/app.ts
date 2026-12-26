import { ClientCreateError } from './lib/clientCreates';
import { AttachmentRetiredError } from './lib/attachmentGC';
import 'express-async-errors';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import cors, { CorsOptions } from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { ZodError } from 'zod';

import { pool } from './db/pool';
import authRouter from './routes/auth';
import accountRouter from './routes/account';
import adminRouter from './routes/admin';
import appStoreRouter from './routes/appStore';
import homesRouter from './routes/homes';
import locationsRouter from './routes/locations';
import itemsRouter from './routes/items';
import activityRouter from './routes/activity';
import { authRateLimit } from './lib/rateLimits';
import { getCsvEnv, isProduction } from './lib/env';
import { sendOperationalAlert } from './lib/alerts';
import { createErrorRateAlertMiddleware } from './lib/errorRateAlerts';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  configureTrustProxy(app);

  app.use(helmet({
    crossOriginOpenerPolicy: {
      policy: 'same-origin-allow-popups',
    },
    contentSecurityPolicy: {
      directives: {
        'connect-src': ["'self'", 'https://accounts.google.com', 'https://appleid.apple.com'],
        'frame-src': ["'self'", 'https://accounts.google.com', 'https://appleid.apple.com'],
        'img-src': ["'self'", 'data:', 'https:'],
        'script-src': ["'self'", 'https://accounts.google.com', 'https://appleid.cdn-apple.com'],
      },
    },
  }));
  app.use(cors(corsOptions()));
  app.use(assignRequestId);
  app.use(httpLogger());
  app.use(createErrorRateAlertMiddleware());
  app.use(express.json({ limit: '2mb' }));

  app.get('/health/live', (_req, res) => res.json({ ok: true }));
  app.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true, db: true });
    } catch {
      res.status(503).json({ ok: false, db: false });
    }
  });

  app.get(['/apple-app-site-association', '/.well-known/apple-app-site-association'], (_req, res) => {
    res.type('application/json').send(appleAppSiteAssociation());
  });

  app.use('/auth', authRateLimit, authRouter);
  app.use('/account', accountRouter);
  app.use('/app-store', appStoreRouter);
  app.use('/homes', homesRouter);
  app.use('/homes/:homeId/activity', activityRouter);
  app.use('/homes/:homeId/locations', locationsRouter);
  app.use('/homes/:homeId/items', itemsRouter);

  configureStaticWeb(app);
  app.use('/admin', adminRouter);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ClientCreateError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    if (err instanceof AttachmentRetiredError) {
      res.status(409).json({ error: err.message, code: 'attachment_retired' });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({ error: 'Validation error', details: err.issues });
      return;
    }
    const clientStatus = clientErrorStatus(err);
    if (clientStatus) {
      res.status(clientStatus).json({ error: clientStatus === 413 ? 'Request body too large' : 'Invalid request' });
      return;
    }

    logError(err, res.locals.requestId);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

// PostgreSQL rejections of a request value: malformed UUID or date, a number
// outside the column range, or text the database cannot store (NUL).
const INVALID_INPUT_SQLSTATES = new Set(['22P02', '22P05', '22003', '22007', '22008', '22021']);

// Errors caused by the request itself: body-parser rejections (malformed JSON,
// oversized or undecodable bodies) and input PostgreSQL refused to store.
function clientErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const { status, expose, code, severity } = err as { status?: unknown; expose?: unknown; code?: unknown; severity?: unknown };
  if (expose === true && typeof status === 'number' && status >= 400 && status < 500) return status;
  if (typeof severity === 'string' && typeof code === 'string' && INVALID_INPUT_SQLSTATES.has(code)) return 400;
  return undefined;
}

function configureStaticWeb(app: ReturnType<typeof express>): void {
  const webRoot = staticWebRoot();
  if (!webRoot) {
    return;
  }

  const indexPath = path.join(webRoot, 'index.html');
  const adminPath = path.join(webRoot, 'admin.html');
  const sendIndex = (_req: Request, res: Response) => {
    res.sendFile(indexPath);
  };
  const sendAdmin = (_req: Request, res: Response) => {
    res.sendFile(adminPath);
  };

  app.use(express.static(webRoot, { index: false }));
  app.use('/web', express.static(webRoot, { index: false }));
  // Link previews are public. Item details are loaded by the signed-in client
  // through the home-authorized API, never embedded in unauthenticated HTML.
  app.get(['/items/:homeId/:itemId', '/web/items/:homeId/:itemId'], sendIndex);
  app.get(['/', '/web', '/web/'], sendIndex);
  app.get(['/admin', '/admin/'], fs.existsSync(adminPath) ? sendAdmin : sendIndex);
}

function appleAppSiteAssociation() {
  return {
    applinks: {
      apps: [],
      details: [
        {
          appID: `${associatedDomainsTeamId()}.${associatedDomainsBundleId()}`,
          paths: ['/items/*'],
        },
      ],
    },
  };
}

function associatedDomainsTeamId(): string {
  return process.env.APPLE_TEAM_ID?.trim() || 'V6JPQCD336';
}

function associatedDomainsBundleId(): string {
  return process.env.APP_STORE_BUNDLE_ID?.trim()
    || process.env.APPLE_BUNDLE_ID?.trim()
    || 'com.jimgreco.stufftracker';
}

function staticWebRoot(): string | undefined {
  const candidates = [
    process.env.STUFF_WEB_DIR,
    path.resolve(__dirname, '../web'),
    path.resolve(__dirname, '../../web'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  return candidates.find((candidate) => fs.existsSync(path.join(candidate, 'index.html')));
}

const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,128}$/;

function assignRequestId(req: Request, res: Response, next: NextFunction): void {
  const header = req.header('x-request-id');
  const requestId = header && REQUEST_ID_PATTERN.test(header) ? header : randomUUID();
  res.locals.requestId = requestId;
  res.setHeader('x-request-id', requestId);
  next();
}

function httpLogger() {
  if (process.env.NODE_ENV === 'test') {
    return (_req: Request, _res: Response, next: NextFunction) => next();
  }

  if (!isProduction()) {
    return morgan('short');
  }

  return morgan((tokens, req: Request, res: Response) => JSON.stringify({
    timestamp: new Date().toISOString(),
    level: Number(tokens.status(req, res)) >= 500 ? 'error' : 'info',
    event: 'http_request',
    request_id: res.locals.requestId,
    method: req.method,
    path: req.path,
    status: Number(tokens.status(req, res)),
    duration_ms: Number(tokens['response-time'](req, res)),
    content_length: tokens.res(req, res, 'content-length') ?? null,
    remote_addr: tokens['remote-addr'](req, res),
    user_agent: tokens['user-agent'](req, res) ?? null,
  }));
}

function logError(err: unknown, requestId: string | undefined): void {
  if (!isProduction()) {
    console.error(err);
    return;
  }

  const error = err instanceof Error
    ? { name: err.name, message: err.message, stack: err.stack }
    : { name: 'UnknownError', message: String(err) };

  const event = {
    timestamp: new Date().toISOString(),
    level: 'error',
    event: 'unhandled_error',
    request_id: requestId,
    error,
  };

  console.error(JSON.stringify(event));
  void sendOperationalAlert({
    level: 'error',
    event: 'unhandled_error',
    request_id: requestId,
    message: error.message,
    error,
  });
}

function corsOptions(): CorsOptions {
  const configuredOrigins = getCsvEnv('CORS_ORIGINS');
  const developmentOrigins = isProduction()
    ? []
    : [
        'http://localhost:3000',
        'http://localhost:4173',
        'http://localhost:5173',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:4173',
        'http://127.0.0.1:5173',
      ];
  const allowedOrigins = new Set([...configuredOrigins, ...developmentOrigins]);

  return {
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }

      callback(null, allowedOrigins.has(origin));
    },
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  };
}

function configureTrustProxy(app: ReturnType<typeof express>): void {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) {
    return;
  }

  if (/^\d+$/.test(raw)) {
    app.set('trust proxy', Number(raw));
    return;
  }

  if (raw === 'true') {
    app.set('trust proxy', 1);
    return;
  }

  app.set('trust proxy', raw.includes(',') ? raw.split(',').map((part) => part.trim()) : raw);
}
