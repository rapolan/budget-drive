import React, { createContext, useContext, useEffect, useLayoutEffect, useState, ReactNode, useCallback } from 'react';
import { authApi, CurrentUser } from '@/api/auth';
import { signupApi, SignupRequest } from '@/api/signup';
import { setLookPerson } from '@/utils/myLook';
import { SESSION_ENDED_EVENT, clearSessionEndedNotice } from '@/api/sessionEnd';
import { endTabSession, startTabSession, storedToken } from '@/api/tabSession';

interface AuthContextType {
  user: CurrentUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  login: (email: string, password: string) => Promise<boolean>;
  signup: (data: SignupRequest) => Promise<boolean>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const isAuthenticated = !!user;

  // Each person has their own look (ARCHITECTURE section 100). Before the
  // paint, so nobody sees the last person's. While the first check runs, the
  // page keeps the look it opened with.
  const personId = user?.id ?? null;
  useLayoutEffect(() => {
    if (!isLoading) setLookPerson(personId);
  }, [isLoading, personId]);

  // Check if we have a stored token and fetch user info
  const refreshUser = useCallback(async () => {
    const token = storedToken();
    if (!token) {
      setIsLoading(false);
      return;
    }

    // Add a 5-second timeout so we never hang forever
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Auth check timed out')), 5000)
    );

    try {
      const response = await Promise.race([authApi.getCurrentUser(), timeout]);
      if (response.success && response.data) {
        setUser(response.data);
      } else {
        // Non-success response (shouldn't happen, but be safe)
        endTabSession(token);
        setUser(null);
      }
    } catch (err) {
      // Only an actual auth rejection (401 - token invalid/expired) should
      // clear credentials and force a logout. A 429 (rate limit), a network
      // error, or the 5s timeout above are transient/unrelated to whether
      // the token is still valid - clearing credentials on those would
      // silently log the user out from under an in-progress action (and
      // wipe any unsaved local state) over a server hiccup, not a real
      // auth failure.
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        // Only the token that was refused, never a newer one.
        endTabSession(token);
        if (!storedToken()) setUser(null);
      }
      // Otherwise: leave the existing token/user alone and just stop loading.
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Initialize auth state on mount
  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string): Promise<boolean> => {
    setError(null);
    // NOTE: Do NOT set isLoading here — that shows the full-page spinner.
    // The Login page manages its own isSubmitting state for the button.

    try {
      const response = await authApi.login({ email, password });

      if (response.success && response.data) {
        // The tab is theirs from here; whoever was on screen goes first.
        startTabSession(response.data.token, response.data.tenantId);
        setUser(null);

        // Fetch full user info (loads user into state)
        await refreshUser();
        return true;
      } else {
        setError(response.error || 'Login failed');
        return false;
      }
    } catch (err: any) {
      // Extract the most useful error message from the response
      const serverError = err.response?.data?.error;
      const serverMessage = err.response?.data?.message;
      const status = err.response?.status;
      const errorMessage = serverError || serverMessage ||
        (status === 500 ? 'Server error — please try again' : err.message) ||
        'Login failed';
      setError(errorMessage);
      return false;
    }
  };

  const signup = async (data: SignupRequest): Promise<boolean> => {
    setError(null);
    // Same rule as login: do NOT set isLoading here - the Signup page
    // manages its own isSubmitting state for the button.

    try {
      const response = await signupApi.signup(data);

      if (response.success && response.data) {
        startTabSession(response.data.token, response.data.tenantId);
        setUser(null);

        await refreshUser();
        return true;
      } else {
        setError(response.error || 'Signup failed');
        return false;
      }
    } catch (err: any) {
      const serverError = err.response?.data?.error;
      const serverMessage = err.response?.data?.message;
      const status = err.response?.status;
      const errorMessage = serverError || serverMessage ||
        (status === 500 ? 'Server error — please try again' : err.message) ||
        'Signup failed';
      setError(errorMessage);
      return false;
    }
  };

  // Sign out everywhere (fix/session-tokens): POST /auth/logout FIRST, while
  // the token is still stored so the request carries it - the server then
  // cancels every token this person holds, on every device. Local storage is
  // cleared afterwards whether that call succeeds, fails, or hangs (5s cap).
  const logout = async (): Promise<void> => {
    clearSessionEndedNotice(); // a deliberate sign-out is not "your session ended"
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Logout timed out')), 5000);
    });
    try {
      await Promise.race([authApi.logout(), timeout]);
    } catch {
      // Network error, timeout, or an already-cancelled token - signing out locally anyway.
    } finally {
      clearTimeout(timer);
      endTabSession(); // leaves the session of someone who signed in meanwhile
      setUser(null);
      setError(null);
    }
  };

  // The API client refused a request's token (it expired, or was cancelled
  // by a logout elsewhere, a password change, deactivation...): sign this
  // tab out now, so ProtectedRoute sends the user to the login page. The same
  // when another tab removed the session (api/tabSession.ts).
  useEffect(() => {
    const onSessionEnded = () => {
      setUser(null);
      setIsLoading(false);
    };
    window.addEventListener(SESSION_ENDED_EVENT, onSessionEnded);
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onSessionEnded);
  }, []);

  const value: AuthContextType = {
    user,
    isAuthenticated,
    isLoading,
    error,
    login,
    signup,
    logout,
    refreshUser,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
