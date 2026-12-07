import { TOKEN_SECRET } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { requireUser } from '../http/guards.js';

function requireJsonObject(body) {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new DomainError('VALIDATION', 'Request body must be a JSON object');
  }
  return body;
}

export function registerAuthRoutes(router, { authService, tokenSecret = TOKEN_SECRET }) {
  router.post('/api/auth/signup', async ({ body }) => {
    const payload = requireJsonObject(body);
    const result = await authService.signup({
      name: payload.name,
      email: payload.email,
      password: payload.password,
      role: payload.role,
    });
    return { status: 201, body: result };
  });

  router.post('/api/auth/login', async ({ body }) => {
    const payload = requireJsonObject(body);
    const result = await authService.login({
      email: payload.email,
      password: payload.password,
    });
    return { status: 200, body: result };
  });

  router.get('/api/auth/me', async ({ request }) => {
    const user = requireUser(request, { secret: tokenSecret });
    const result = await authService.getMe(user.id);
    return { status: 200, body: result };
  });

  return router;
}
