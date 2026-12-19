/**
 * Express Application Setup
 * Main application configuration with middleware
 */

import express, { Application, Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import { config } from './config/env';
import { query } from './config/database';
import { errorHandler } from './middleware/errorHandler';
import { publicRoute } from './middleware/requireRole';
import { sanitizeBody, validateRequired } from './middleware/validate';
import { apiLimiter, signupCodeLimiter, signupLimiter } from './middleware/rateLimiter';
import {
  requestLoggingMiddleware,
  errorLoggingMiddleware,
  slowRequestMiddleware,
} from './middleware/loggingMiddleware';
import authRoutes from './routes/authRoutes';
import tenantRoutes from './routes/tenantRoutes';
import studentRoutes from './routes/studentRoutes';
import enrollmentRoutes from './routes/enrollmentRoutes';
import guardianRoutes from './routes/guardianRoutes';
import searchRoutes from './routes/searchRoutes';
import instructorRoutes from './routes/instructorRoutes';
import userRoutes from './routes/userRoutes';
import vehicleRoutes from './routes/vehicleRoutes';
import lessonRoutes from './routes/lessonRoutes';
import paymentRoutes from './routes/paymentRoutes';
import availabilityRoutes from './routes/availabilityRoutes';
import treasuryRoutes from './routes/treasuryRoutes';

import notificationRoutes from './routes/notifications';
import dashboardRoutes from './routes/dashboardRoutes';
import feeFlagRoutes from './routes/feeFlagRoutes';
import calendarFeedRoutes from './routes/calendarFeedRoutes';
import calendarFeedService from './services/calendarFeedService';
import googleCalendarRoutes from './routes/googleCalendarRoutes';
import * as googleCalendarController from './controllers/googleCalendarController';
import certificateRoutes from './routes/certificateRoutes';
import approvalRoutes from './routes/approvalRoutes';
import certificateStockRoutes from './routes/certificateStockRoutes';
import classroomRoutes from './routes/classroomRoutes';
import onboardingRoutes from './routes/onboardingRoutes';
import * as signupController from './controllers/signupController';

// Create Express app
const app: Application = express();

// Trust the first hop reverse proxy (Railway terminates TLS in front of
// this app and forwards over plain HTTP internally) - without this,
// Express reports req.protocol/req.secure from its own plaintext
// connection to the proxy, never 'https', even though the real client
// request was HTTPS. This is what makes req.protocol trustworthy for
// building this server's own public base URL (see calendarFeedRoutes.ts).
app.set('trust proxy', 1);

// =====================================================
// MIDDLEWARE
// =====================================================

// Security headers - must be first
app.use(helmet());

// CORS - Allow requests from frontend
app.use(
  cors({
    origin: config.ALLOWED_ORIGINS,
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Tenant-ID'],
    // Content-Disposition: withdrawal-transcript download filename must be
    // readable by frontend JS (apiClient uses axios + a blob download, not
    // a plain browser navigation) - CORS hides all response headers from
    // JS except those explicitly exposed here.
    exposedHeaders: ['X-Tenant-ID', 'Content-Disposition'],
  })
);

// Body parsing
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Structured logging middleware
app.use(requestLoggingMiddleware);
app.use(slowRequestMiddleware(1000)); // Warn for requests taking > 1s

// Request logging (HTTP format for development)
if (config.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  app.use(morgan('combined'));
}

// Sanitize all request bodies
app.use(sanitizeBody);

// Rate limiting - general API limiter
app.use(apiLimiter);

// =====================================================
// ROUTES
// =====================================================

// Health check endpoint. Tests only that the database answers (`SELECT 1`) -
// never for any particular row: it previously looked for the demo seed
// account, so a clean production database reported "degraded" forever, and
// it returned HTTP 200 even when the database was unreachable
// (fix/health-check-and-small-fixes, docs/ARCHITECTURE.md section 56).
app.get('/health', publicRoute(), async (_req: Request, res: Response) => {
  let dbStatus: 'healthy' | 'unreachable' = 'healthy';
  try {
    await query('SELECT 1');
  } catch (e) {
    dbStatus = 'unreachable';
  }

  res.status(dbStatus === 'healthy' ? 200 : 503).json({
    success: dbStatus === 'healthy',
    status: dbStatus === 'healthy' ? 'UP' : 'DEGRADED',
    message: 'Budget Driving School API is running',
    database: dbStatus,
    environment: config.NODE_ENV,
    version: config.API_VERSION,
    timestamp: new Date().toISOString(),
  });
});

// API version prefix
const API_PREFIX = `/api/${config.API_VERSION}`;

// API Routes

// -----------------------------------------------------------------------
// PUBLIC: ICS calendar feed — no auth required, token IS the credential
// Registered FIRST so no router-level auth middleware can intercept it
// -----------------------------------------------------------------------
app.get(`${API_PREFIX}/calendar-feed/:token.ics`, publicRoute(), async (req: Request, res: Response) => {
  try {
    const { token } = req.params;
    const instructor = await calendarFeedService.getInstructorByFeedToken(token);

    if (!instructor) {
      return res.status(404).send('Calendar feed not found');
    }

    const icsContent = await calendarFeedService.generateICSFeed(
      instructor.id,
      instructor.tenantId
    );

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    // "inline" (not "attachment") - this endpoint is the SUBSCRIPTION url
    // (Google/Apple "add calendar from URL"), which needs the response
    // treated as a live resource the client re-fetches on its own
    // schedule, not a one-time file to download and save. "attachment"
    // forces a browser download prompt instead of letting the calendar
    // app add it as a subscription.
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${instructor.fullName.replace(/[^a-zA-Z0-9]/g, '_')}_lessons.ics"`
    );
    // A short max-age (matching the feed's own X-PUBLISHED-TTL/
    // REFRESH-INTERVAL hints, both PT1H) lets intermediate caches/CDNs and
    // any client that respects HTTP caching avoid hammering this endpoint,
    // without the multi-day staleness a long max-age would risk - the
    // previous no-store actively fought caching for no benefit, since nothing
    // here is sensitive or user-specific in a way that requires disabling it.
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(icsContent);
  } catch (error: any) {
    console.error('Error generating calendar feed:', error);
    return res.status(500).send('Error generating calendar feed');
  }
});

// -----------------------------------------------------------------------
// PUBLIC: invite-code signup — no auth required, there is no account yet.
// Registered directly on the app, same exception as the ICS feed and
// Google OAuth callback above — never via a Router, so no router-level
// middleware can ever apply here, by construction.
// -----------------------------------------------------------------------
app.post(`${API_PREFIX}/signup/validate-code`, publicRoute(), signupCodeLimiter, signupController.validateCode);
app.post(
  `${API_PREFIX}/signup`,
  publicRoute(),
  signupLimiter,
  validateRequired(['code', 'schoolName', 'ownerFullName', 'ownerEmail', 'ownerPassword']),
  signupController.signup
);

// -----------------------------------------------------------------------
// PUBLIC: Google OAuth callback — no auth required, Google redirects the
// bare browser here with no Authorization header. Registered directly on
// the app, same exception as the ICS feed and signup routes above. The
// `state` parameter (a short-lived, signed JWT) is what verifies this
// request actually belongs to a real in-progress connect flow for a
// specific instructor/tenant - see utils/googleOAuthState.ts.
//
// MUST stay above every app.use(API_PREFIX, ...) router mount below. Any
// router that applies `router.use(authenticate)` as a blanket (no path
// argument - studentRoutes, vehicleRoutes, lessonRoutes, instructorRoutes,
// and most others) runs that middleware for EVERY request under
// API_PREFIX that reaches it, rejecting with 401 before Express ever
// checks whether the path matches one of that router's own routes. This
// route previously sat below several such routers (studentRoutes,
// vehicleRoutes, lessonRoutes among them) and was rejected with 401
// before its own handler ever ran - reproduced live in production: the
// browser landed on {"success":false,"error":"Authentication required.
// No token provided."} after the instructor approved on Google's own
// consent screen.
// -----------------------------------------------------------------------
app.get(`${API_PREFIX}/google-calendar/oauth-callback`, publicRoute(), googleCalendarController.oauthCallback);

app.use(`${API_PREFIX}/auth`, authRoutes); // Auth routes (sign-in and invite limiters applied per-route in authRoutes.ts, credential endpoints only)
app.use(API_PREFIX, tenantRoutes);
app.use(API_PREFIX, studentRoutes);
app.use(API_PREFIX, enrollmentRoutes);
app.use(API_PREFIX, guardianRoutes);
app.use(API_PREFIX, searchRoutes);
app.use(API_PREFIX, instructorRoutes);
app.use(API_PREFIX, vehicleRoutes);
app.use(API_PREFIX, lessonRoutes);
app.use(`${API_PREFIX}/users`, userRoutes); // User management routes
app.use(API_PREFIX, paymentRoutes);
app.use(API_PREFIX, availabilityRoutes);
app.use(`${API_PREFIX}/treasury`, treasuryRoutes);

app.use(`${API_PREFIX}/notifications`, notificationRoutes);
app.use(API_PREFIX, dashboardRoutes);
app.use(API_PREFIX, feeFlagRoutes);
app.use(API_PREFIX, certificateRoutes);
app.use(API_PREFIX, approvalRoutes);
app.use(API_PREFIX, certificateStockRoutes);
app.use(API_PREFIX, classroomRoutes);

// Authenticated calendar feed management (feed/status, feed/setup, regenerate)
app.use(`${API_PREFIX}/calendar-feed`, calendarFeedRoutes);

// Authenticated Google Calendar connection management (connect/status/disconnect)
// The public oauth-callback route itself is registered much earlier,
// above the first blanket-authenticate router - see that registration's
// own comment for why.
app.use(API_PREFIX, googleCalendarRoutes);

// First-login onboarding wizard resume/redirect state
app.use(API_PREFIX, onboardingRoutes);

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'Route not found',
  });
});

// =====================================================
// ERROR HANDLING
// =====================================================

// Error logging middleware (before error handler)
app.use(errorLoggingMiddleware);

// Global error handler (must be last)
app.use(errorHandler);

export default app;
