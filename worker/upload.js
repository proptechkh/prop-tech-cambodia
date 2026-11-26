import { jsonResponse, errorResponse } from './utils.js';
import { authenticate } from './auth.js';

const extensions = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/gif', 'gif'], ['image/webp', 'webp'],
]);

async function hasImageSignature(file) {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = (offset, bytes) => bytes.every((byte, index) => header[offset + index] === byte);
  switch (file.type) {
    case 'image/jpeg': return matches(0, [255, 216, 255]);
    case 'image/png': return matches(0, [137, 80, 78, 71, 13, 10, 26, 10]);
    case 'image/gif': return matches(0, [71, 73, 70, 56, 55, 97]) || matches(0, [71, 73, 70, 56, 57, 97]);
    case 'image/webp': return matches(0, [82, 73, 70, 70]) && matches(8, [87, 69, 66, 80]);
    default: return false;
  }
}

export async function handleImage(env, path) {
  if (!env.BUCKET) return errorResponse('Image not found', 404);
  const key = path.slice('/api/images/'.length);
  const published = await env.DB.prepare(
    "SELECT 1 FROM property_images i JOIN properties p ON p.id = i.property_id WHERE i.storage_path = ? AND p.status = 'active'"
  ).bind(key).first();
  if (!published) return errorResponse('Image not found', 404);
  const object = await env.BUCKET.get(key);
  const type = object?.httpMetadata?.contentType;
  if (!object || !extensions.has(type)) return errorResponse('Image not found', 404);
  return new Response(object.body, {
    headers: { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
  });
}

export async function handleUpload(request, env, path, method) {
  if (!env.BUCKET) return errorResponse('Photo storage is not enabled', 503);
  if (method !== 'POST') return errorResponse('Method not allowed', 405);

  const auth = await authenticate(request, env);
  if (!auth) return errorResponse('Unauthorized', 401);

  // POST /api/upload - Upload image to R2
  if (path === '/api/upload') {
    const formData = await request.formData();
    const file = formData.get('file');

    if (!(file instanceof File)) return errorResponse('No file provided');

    // Validate file type
    if (!extensions.has(file.type)) {
      return errorResponse('Invalid file type. Only JPEG, PNG, WebP and GIF are allowed.');
    }

    // Validate file size (5MB max)
    if (file.size > 5 * 1024 * 1024) {
      return errorResponse('File too large. Maximum size is 5MB.');
    }

    const fileExt = extensions.get(file.type);
    if (!await hasImageSignature(file)) return errorResponse('Invalid image contents', 415);
    const fileName = `${crypto.randomUUID()}.${fileExt}`;
    const key = `properties/${auth.userId}/${fileName}`;

    // Upload to R2
    await env.BUCKET.put(key, file.body, {
      httpMetadata: { contentType: file.type },
    });

    // Generate public URL (if bucket is public) or presigned URL
    const publicUrl = `/api/images/${key}`;

    return jsonResponse({
      url: publicUrl,
      key: key,
      message: 'Upload successful',
    }, 201);
  }

  return errorResponse('Route not found', 404);
}
