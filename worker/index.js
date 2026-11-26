import { handleAuth } from './auth.js';
import { handleProperties } from './properties.js';
import { handleFavorites } from './favorites.js';
import { handleReports } from './reports.js';
import { handleAdmin } from './admin.js';
import { handleUpload, handleImage } from './upload.js';
import { handleLocations } from './locations.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function corsResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS, ...headers },
  });
}

function errorResponse(message, status = 400) {
  return corsResponse({ error: message }, status);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Handle CORS preflight
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      // Health check
      if (path === '/api/health') {
        return corsResponse({ status: 'ok', timestamp: Date.now() });
      }

      // Auth routes (stricter rate limit: 10 per minute)
      if (path.startsWith('/api/auth/')) {
        if (['/api/auth/signup','/api/auth/login'].includes(path) && method === 'POST') {
          const key = request.headers.get('CF-Connecting-IP') || 'unknown';
          const { success } = await env.AUTH_RATE_LIMIT.limit({ key });
          if (!success) {
            return errorResponse('Too many attempts. Please try again later.', 429);
          }
        }
        return await handleAuth(request, env, path, method);
      }

      // Property routes
      if (path.startsWith('/api/properties') || path === '/api/properties') {
        return await handleProperties(request, env, path, method, url);
      }

      // Favorites routes
      if (path.startsWith('/api/favorites')) {
        return await handleFavorites(request, env, path, method);
      }

      // Reports routes
      if (path.startsWith('/api/reports')) {
        return await handleReports(request, env, path, method);
      }

      // Admin routes
      if (path.startsWith('/api/admin')) {
        return await handleAdmin(request, env, path, method);
      }

      if (path.startsWith('/api/images/') && method === 'GET') return await handleImage(env, path);

      // Upload routes
      if (path.startsWith('/api/upload')) {
        return await handleUpload(request, env, path, method);
      }

      // Locations routes
      if (path.startsWith('/api/locations')) {
        return await handleLocations(request, env, path, method);
      }

      return errorResponse('Not found', 404);
    } catch (err) {
      console.error('Worker error:', err);
      return errorResponse('Internal server error', 500);
    }
  },
};
