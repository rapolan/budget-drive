/**
 * Authentication Controller
 * HTTP handlers for authentication endpoints
 */

import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import * as authService from '../services/authService';
import * as userService from '../services/userService';
import * as sessionService from '../services/sessionService';
import { setLogDetails } from '../middleware/loggingMiddleware';
import { maskEmail } from '../utils/redact';

/**
 * @route   POST /api/v1/auth/login
 * @desc    Authenticate user and return JWT token
 * @access  Public
 */
export const login = asyncHandler(async (req: Request, res: Response) => {
  const { email, password } = req.body;

  // A failed sign-in stays visible in the log as its request's warn line,
  // named "Sign-in failed", with the email masked (j***@school.example) and
  // never the password (§95). Set before the attempt: whatever refuses it
  // (missing field, wrong password, no membership) writes the same line.
  setLogDetails(res, { message: 'Sign-in failed', context: { email: maskEmail(email) } });

  // Validate required fields
  if (!email || !password) {
    res.status(400).json({
      success: false,
      error: 'Email and password are required',
    });
    return;
  }

  const result = await authService.login(email, password);

  // Signed in: the same line (info) says so, with the same masked email.
  setLogDetails(res, { message: 'Signed in' });

  res.json({
    success: true,
    data: {
      user: result.user,
      token: result.token,
      tenantId: result.tenantId,
    },
    message: 'Login successful',
  });
});

/**
 * @route   POST /api/v1/auth/logout
 * @desc    Sign out EVERYWHERE: bumps the user's token_version, which cancels
 *          every token they hold on every device (and at every school), not
 *          just the one this request carried. The client also clears its own
 *          copy.
 * @access  Private
 */
export const logout = asyncHandler(async (req: Request, res: Response) => {
  // authenticate() guarantees req.user here.
  await sessionService.revokeAllSessions(req.user!.userId);

  res.json({
    success: true,
    message: 'Logged out successfully',
  });
});

/**
 * @route   GET /api/v1/auth/me
 * @desc    Get current authenticated user info
 * @access  Private
 */
export const getCurrentUser = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user?.userId;
  const tenantId = req.user?.tenantId;

  if (!userId || !tenantId) {
    res.status(401).json({
      success: false,
      error: 'Not authenticated',
    });
    return;
  }

  const user = await authService.getCurrentUser(userId, tenantId);

  res.json({
    success: true,
    data: user,
  });
});

/**
 * @route   PATCH /api/v1/auth/me
 * @desc    Update the caller's OWN full name and phone (nothing else)
 * @access  Private (any authenticated role)
 */
export const updateCurrentUser = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user?.userId;
  const tenantId = req.user?.tenantId;

  if (!userId || !tenantId) {
    res.status(401).json({
      success: false,
      error: 'Not authenticated',
    });
    return;
  }

  // Only these two fields are ever read from the body; the route's
  // rejectUnknownBodyFields guard already refused anything else.
  const { fullName, phone } = req.body as { fullName: string; phone?: string | null };
  const user = await authService.updateCurrentUserProfile(userId, tenantId, { fullName, phone });

  res.json({
    success: true,
    data: user,
    message: 'Profile updated',
  });
});

/**
 * @route   GET /api/v1/auth/invite-info?token=...
 * @desc    Look up a pending invite (to pre-fill the accept-invite form)
 * @access  Public (requires a valid invite token)
 */
export const getInviteInfo = asyncHandler(async (req: Request, res: Response) => {
  const token = req.query.token;

  if (typeof token !== 'string' || !token) {
    res.status(400).json({
      success: false,
      error: 'Invite token is required',
    });
    return;
  }

  const info = await userService.getInviteInfo(token);

  res.json({
    success: true,
    data: info,
  });
});

/**
 * @route   POST /api/v1/auth/accept-invite
 * @desc    Accept a team invite: sets a password (and the user's name, when
 *          provided) and activates the membership
 * @access  Public (requires a valid invite token)
 */
export const acceptInvite = asyncHandler(async (req: Request, res: Response) => {
  const { token, password, fullName } = req.body;

  // Only the token is required up front: whether a password is needed
  // depends on the account (a brand-new invitee sets one; an existing
  // account's password is never touched and any password sent is ignored),
  // which the service decides.
  if (!token || typeof token !== 'string') {
    res.status(400).json({
      success: false,
      error: 'Invite token is required',
    });
    return;
  }

  // req.user is set only when the request carried a valid session
  // (optionalAuthenticate); an existing account must be signed in as itself.
  const membership = await userService.acceptInvite(
    token,
    typeof password === 'string' ? password : undefined,
    fullName,
    req.user?.userId
  );

  res.json({
    success: true,
    data: membership,
    message: 'Invite accepted. You can now log in.',
  });
});

/**
 * @route   POST /api/v1/auth/change-password
 * @desc    Change user password
 * @access  Private
 */
export const changePassword = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user?.userId;
  const { currentPassword, newPassword } = req.body;

  if (!userId) {
    res.status(401).json({
      success: false,
      error: 'Not authenticated',
    });
    return;
  }

  if (!currentPassword || !newPassword) {
    res.status(400).json({
      success: false,
      error: 'Current password and new password are required',
    });
    return;
  }

  // Cancels every existing token for this user (all devices)...
  const tokenVersion = await authService.changePassword(userId, currentPassword, newPassword);
  // ...then keeps THIS device signed in with a fresh token. Older clients that
  // ignore data.token are simply signed out on their next request.
  const token = authService.issueTokenForSession(req.user!, tokenVersion);

  res.json({
    success: true,
    data: { token },
    message: 'Password changed successfully',
  });
});
