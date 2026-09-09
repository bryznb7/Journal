import { createClerkClient } from '@clerk/backend';

function required(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function webUrl(env, name, { localHttp = false } = {}) {
  const value = required(env, name);
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(localHttp && url.protocol === 'http:' && loopback)) {
    throw new Error(`${name} must use HTTPS, except for local loopback development.`);
  }
  return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/$/, ''));
}

export function loadAuthConfig(env = process.env) {
  return {
    publishableKey: required(env, 'CLERK_PUBLISHABLE_KEY'),
    secretKey: required(env, 'CLERK_SECRET_KEY'),
    frontendApiUrl: webUrl(env, 'CLERK_FRONTEND_API_URL'),
    signInUrl: webUrl(env, 'CLERK_SIGN_IN_URL'),
    userProfileUrl: webUrl(env, 'CLERK_USER_PROFILE_URL'),
    origin: webUrl(env, 'DAYBOOK_ORIGIN', { localHttp: true })
  };
}

export function createClerkAuthenticator(config, clerkClient = createClerkClient({
  publishableKey: config.publishableKey,
  secretKey: config.secretKey
})) {
  return async function authenticate(request) {
    const state = await clerkClient.authenticateRequest(request, {
      authorizedParties: [config.origin]
    });
    if (state.status === 'handshake') return { kind: 'handshake', headers: state.headers };
    if (!state.isAuthenticated) return { kind: 'signed-out', headers: state.headers };
    const { userId } = state.toAuth();
    return typeof userId === 'string' && userId
      ? { kind: 'signed-in', clerkUserId: userId, headers: state.headers }
      : { kind: 'signed-out', headers: state.headers };
  };
}
