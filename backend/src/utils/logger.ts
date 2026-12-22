/**
 * Structured Logger Utility
 * Provides consistent, structured logging across the application
 */

export enum LogLevel {
  DEBUG = 'debug',
  INFO = 'info',
  WARN = 'warn',
  ERROR = 'error',
}

interface LogContext {
  [key: string]: any;
}

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: LogContext;
  error?: {
    name: string;
    message: string;
    stack?: string;
  };
  service: string;
  environment: string;
}

/**
 * The 4xx status an error carries (AppError.statusCode, or an http-errors
 * style `status` such as body-parser's), or null for anything else.
 */
export function clientErrorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const { statusCode, status } = error as { statusCode?: unknown; status?: unknown };
  const code = typeof statusCode === 'number' ? statusCode : typeof status === 'number' ? status : null;
  return code !== null && code >= 400 && code < 500 ? code : null;
}

class Logger {
  private service: string;
  private environment: string;

  constructor(service: string = 'budget-driving-app') {
    this.service = service;
    this.environment = process.env.NODE_ENV || 'development';
  }

  /**
   * Format log entry as structured JSON
   */
  private formatLogEntry(
    level: LogLevel,
    message: string,
    context?: LogContext,
    error?: Error
  ): LogEntry {
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      service: this.service,
      environment: this.environment,
    };

    if (context && Object.keys(context).length > 0) {
      entry.context = context;
    }

    if (error) {
      // The stack is kept in every environment: only unexpected errors reach
      // here with one (an expected 4xx refusal is logged as a warn line
      // without it, see error() below), and in production the stack is what
      // makes them traceable.
      entry.error = {
        name: error.name,
        message: error.message,
        ...(level === LogLevel.ERROR && { stack: error.stack }),
      };
    }

    return entry;
  }

  /**
   * Output log entry to console
   */
  private output(entry: LogEntry): void {
    const logString = JSON.stringify(entry, null, this.environment === 'development' ? 2 : 0);

    switch (entry.level) {
      case LogLevel.DEBUG:
        console.debug(logString);
        break;
      case LogLevel.INFO:
        console.info(logString);
        break;
      case LogLevel.WARN:
        console.warn(logString);
        break;
      case LogLevel.ERROR:
        console.error(logString);
        break;
    }
  }

  /**
   * Log debug message
   */
  debug(message: string, context?: LogContext): void {
    if (this.environment === 'development') {
      const entry = this.formatLogEntry(LogLevel.DEBUG, message, context);
      this.output(entry);
    }
  }

  /**
   * Log info message
   */
  info(message: string, context?: LogContext): void {
    const entry = this.formatLogEntry(LogLevel.INFO, message, context);
    this.output(entry);
  }

  /**
   * Log warning message
   */
  warn(message: string, context?: LogContext): void {
    const entry = this.formatLogEntry(LogLevel.WARN, message, context);
    this.output(entry);
  }

  /**
   * Log error message.
   *
   * An error that carries a 4xx status (an AppError(404), a body-parser 400)
   * is an expected refusal, not a failure of the app: it is written as a warn
   * line with its status and no stack. Services log their caught errors
   * here without knowing which kind they caught.
   */
  error(message: string, error?: Error, context?: LogContext): void {
    const clientStatus = clientErrorStatus(error);
    if (clientStatus !== null) {
      const entry = this.formatLogEntry(LogLevel.WARN, message, { ...context, statusCode: clientStatus }, error);
      this.output(entry);
      return;
    }
    const entry = this.formatLogEntry(LogLevel.ERROR, message, context, error);
    this.output(entry);
  }

  /**
   * Create a child logger with additional context
   */
  child(childContext: LogContext): ChildLogger {
    return new ChildLogger(this, childContext);
  }
}

/**
 * Child logger that inherits parent context
 */
class ChildLogger {
  constructor(
    private parent: Logger,
    private childContext: LogContext
  ) {}

  private mergeContext(context?: LogContext): LogContext {
    return { ...this.childContext, ...context };
  }

  debug(message: string, context?: LogContext): void {
    this.parent.debug(message, this.mergeContext(context));
  }

  info(message: string, context?: LogContext): void {
    this.parent.info(message, this.mergeContext(context));
  }

  warn(message: string, context?: LogContext): void {
    this.parent.warn(message, this.mergeContext(context));
  }

  error(message: string, error?: Error, context?: LogContext): void {
    this.parent.error(message, error, this.mergeContext(context));
  }
}

/**
 * Create logger instances for different services
 */
export const createLogger = (service: string): Logger => {
  return new Logger(service);
};

// Default logger instance
export const logger = new Logger();

export default logger;
