import { jsonResponse, errorResponse, generateId, sanitizeString, validateEmail, validatePhone, getAuthToken } from './utils.js';

// Simple JWT implementation using Web Crypto API
export async function createToken(payload, secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('JWT_SECRET is unavailable');
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = btoa(JSON.stringify({ ...payload, exp: Date.now() + 24 * 60 * 60 * 1000 }));
  const signature = await hmacSHA256(`${header}.${body}`, secret);
  return `${header}.${body}.${signature}`;
}

export async function verifyToken(token, secret) {
  try {
    if (typeof secret !== 'string' || secret.length < 32 || token.length > 512) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, body, signature] = parts;
    const expectedSig = await hmacSHA256(`${header}.${body}`, secret);
    if (!constantTimeEqual(signature, expectedSig)) return null;
    const payload = JSON.parse(atob(body));
    if (!Number.isFinite(payload.exp) || payload.exp <= Date.now() || typeof payload.userId !== 'string') return null;
    return payload;
  } catch {
    return null;
  }
}

async function hmacSHA256(message, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

export async function handleAuth(request, env, path, method) {
  // POST /api/auth/signup - Create account
  if (path === '/api/auth/signup' && method === 'POST') {
    return handleSignup(request, env);
  }

  // POST /api/auth/login - Login
  if (path === '/api/auth/login' && method === 'POST') {
    return handleLogin(request, env);
  }

  // POST /api/auth/logout - Logout
  if (path === '/api/auth/logout' && method === 'POST') {
    return handleLogout(request, env);
  }

  // GET /api/auth/me - Get current user
  if (path === '/api/auth/me' && method === 'GET') {
    return handleMe(request, env);
  }

  // POST /api/auth/refresh - Refresh token
  if (path === '/api/auth/refresh' && method === 'POST') {
    return handleRefresh(request, env);
  }

  return errorResponse('Auth route not found', 404);
}

async function handleSignup(request, env) {
  const body = await request.json();
  const { name, email, phone, password, role } = body ?? {};
  if (![name,email,phone,password].every(value => typeof value === 'string')) return errorResponse('Invalid account details');
  if (role && !['owner','agent'].includes(role)) return errorResponse('Invalid account role');

  if (!name.trim() || !email.trim() || !phone.trim() || !password) {
    return errorResponse('Name, email, phone and password are required');
  }

  const signupEmail = email.trim();
  const signupPhone = phone.replace(/[\s()-]/g, '');
  if (!validateEmail(signupEmail)) {
    return errorResponse('Invalid email address');
  }

  if (!validatePhone(signupPhone)) {
    return errorResponse('Invalid phone number');
  }

  if (password.length < 12 || password.length > 200) {
    return errorResponse('Password must contain 12 to 200 characters');
  }

  // Check if user exists
  const existing = await env.DB.prepare(
    'SELECT id FROM users WHERE email = ? OR phone = ?'
  ).bind(signupEmail, signupPhone).first();

  if (existing) {
    return errorResponse('User with this email or phone already exists', 409);
  }

  const userId = generateId();
  const now = Date.now();
  const user = { id:userId, name:sanitizeString(name,100), email:signupEmail, phone:signupPhone, role:role || 'owner' };
  const token = await createToken({ userId, role:user.role }, env.JWT_SECRET);
  await env.DB.prepare(
    `INSERT INTO users (id, name, email, phone, password_hash, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(user.id, user.name, user.email, user.phone, await hashPassword(password), user.role, now, now).run();

  return jsonResponse({ message:'Account created.', userId, token, user }, 201);
}

async function handleLogin(request, env) {
  const body = await request.json();
  const { email, password } = body;

  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password || password.length > 200) {
    return errorResponse('Email and password are required');
  }

  const user = await env.DB.prepare(
    'SELECT * FROM users WHERE email = ?'
  ).bind(email).first();

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return errorResponse('Invalid email or password', 401);
  }

  if (user.status === 'suspended') {
    return errorResponse('Account suspended', 403);
  }

  if (!user.password_hash.startsWith('pbkdf2$')) {
    const hash = await hashPassword(password);
    const result = await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ? AND status = ?').bind(hash,user.id,user.password_hash,'active').run();
    if (!result.meta.changes) return errorResponse('Please sign in again', 409);
  }
  const token = await createToken({ userId: user.id, role: user.role }, env.JWT_SECRET);

  return jsonResponse({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      role: user.role,
    },
  });
}

async function handleLogout(request, env) {
  const token = getAuthToken(request);
  if (token && await verifyToken(token, env.JWT_SECRET)) {
    // Blacklist token
    await env.KV.put(`blacklist:${token}`, '1', { expirationTtl: 86400 });
  }
  return jsonResponse({ message: 'Logged out' });
}

export async function authenticate(request, env) {
  const token = getAuthToken(request);
  if (!token) return null;
  const payload = await verifyToken(token, env.JWT_SECRET);
  if (!payload || await env.KV.get(`blacklist:${token}`)) return null;
  return await env.DB.prepare(
    "SELECT id AS userId, name, email, phone, role, verified, created_at FROM users WHERE id = ? AND status = 'active'"
  ).bind(payload.userId).first();
}

async function handleMe(request, env) {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);
  const { userId, ...profile } = user;
  return jsonResponse({ user: { id: userId, ...profile } });
}

async function handleRefresh(request, env) {
  const user = await authenticate(request, env);
  if (!user) return errorResponse('Unauthorized', 401);
  return jsonResponse({ token: await createToken({ userId: user.userId, role: user.role }, env.JWT_SECRET) });
}

const encoder = new TextEncoder();
function base64(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function deriveHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  return base64(await crypto.subtle.deriveBits({ name:'PBKDF2', salt, iterations:100000, hash:'SHA-256' }, key, 256));
}

async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${base64(salt)}$${await deriveHash(password,salt)}`;
}

async function verifyPassword(password, hash) {
  if (hash.startsWith('pbkdf2$')) {
    const [,salt,digest] = hash.split('$');
    if (!salt || !digest) return false;
    return constantTimeEqual(await deriveHash(password,Uint8Array.from(atob(salt),c=>c.charCodeAt(0))),digest);
  }
  const legacy = base64(await crypto.subtle.digest('SHA-256',encoder.encode(password+'prop-tech-salt')));
  return constantTimeEqual(legacy,hash);
}
