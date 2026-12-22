/**
 * Server Entry Point
 * Starts the Express server and connects to database
 */

import app from './app';
import { config } from './config/env';
import { getAppEnv, isStaging, resolveAppEnv } from './config/appEnv';
import pool from './config/database';
import { isEmailConfigured, getEmailEnvWarnings } from './config/email';
import { startInstructorLicenseCron, stopInstructorLicenseCron } from './jobs/instructorLicenseCron';

const PORT = config.PORT;

// DELIBERATE BREAK (throwaway branch tmp/smoke-start-break-demo, never merged):
// a module that compiles but is missing at run time, like a broken dependency.
// eslint-disable-next-line @typescript-eslint/no-require-imports
require('./config/this-module-does-not-exist');

// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log('🚗 Budget Driving School - Backend API');
  console.log('==============================================');
  console.log(`Environment: ${config.NODE_ENV}`);
  // APP_ENV: production unless set (config/appEnv.ts). Staging says so loudly.
  console.log(`App environment: ${getAppEnv()}${isStaging() ? ' - TEST COPY, practice data only' : ''}`);
  if (process.env.APP_ENV && resolveAppEnv(process.env.APP_ENV) !== process.env.APP_ENV.trim().toLowerCase()) {
    console.warn(`WARNING: APP_ENV="${process.env.APP_ENV}" is not production, staging or development - behaving as production.`);
  }
  console.log(`Server running on port: ${PORT}`);
  console.log(`API Base URL: http://localhost:${PORT}/api/${config.API_VERSION}`);
  console.log(`Health Check: http://localhost:${PORT}/health`);
  if (isEmailConfigured()) {
    console.log('Email: ON (SMTP)');
  } else {
    console.log('Email: OFF - SMTP_HOST/SMTP_USER/SMTP_PASS are not all set, so no email will be sent.');
  }
  for (const warning of getEmailEnvWarnings()) {
    console.warn(`WARNING: ${warning}`);
  }
  console.log('==============================================');

  startInstructorLicenseCron();
});

// Graceful shutdown
const gracefulShutdown = async () => {
  console.log('\n🛑 Shutting down gracefully...');

  stopInstructorLicenseCron();

  server.close(async () => {
    console.log('✅ HTTP server closed');
    try {
      await pool.end();
      console.log('✅ Database connections closed');
      process.exit(0);
    } catch (error) {
      console.error('❌ Error during shutdown:', error);
      process.exit(1);
    }
  });

  // Force shutdown after 10 seconds
  setTimeout(() => {
    console.error('⚠️  Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
};

// Handle shutdown signals
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Log unhandled rejections but do NOT crash the server
process.on('unhandledRejection', (err: any) => {
  console.error('❌ Unhandled Rejection (server continues running):', err?.message || err);
});

// Handle server-level errors (e.g., EADDRINUSE = port already in use)
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n❌ Port ${PORT} is already in use!`);
    console.error('Run: taskkill /F /IM node.exe /T  — then restart the server.\n');
  } else {
    console.error('Server error:', err);
  }
  process.exit(1);
});

export default server;
