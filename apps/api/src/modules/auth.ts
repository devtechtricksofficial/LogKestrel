import { LoginBody, type Role, type User } from '@logkestrel/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Deps } from '../app.ts';
import { DEMO_ACCOUNT } from '../config.ts';
import type { Sql } from '../db/postgres.ts';
import { HttpError } from '../lib/errors.ts';
import { hashPassword, hashToken, randomToken, verifyPassword } from '../lib/security.ts';

const COOKIE = 'logkestrel_session';
const SESSION_SECONDS = 7 * 24 * 60 * 60;

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

export async function createUser(
  sql: Sql,
  input: { email: string; name: string; password: string; role: Role },
): Promise<void> {
  await sql.query(
    `INSERT INTO users (email, name, password_hash, role) VALUES ($1, $2, $3, $4)
     ON CONFLICT ((lower(email))) DO NOTHING`,
    [input.email, input.name, await hashPassword(input.password), input.role],
  );
}

/** Rejects requests without a valid session. Applied to every /api route except login. */
export function requireSession(sql: Sql) {
  return async (request: FastifyRequest) => {
    const token = request.cookies[COOKIE];
    if (token) {
      const { rows } = await sql.query<User>(
        `SELECT u.id, u.email, u.name, u.role
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [hashToken(token)],
      );
      request.user = rows[0] ?? null;
    }
    if (!request.user) throw new HttpError(401, 'unauthenticated', 'Sign in to continue');
  };
}

export async function requireAdmin(request: FastifyRequest): Promise<void> {
  if (request.user?.role !== 'admin') {
    throw new HttpError(403, 'forbidden', 'Your account has view-only access');
  }
}

export function loginRoutes({ sql, config }: Deps) {
  // Compared against when the email is unknown, so response time doesn't reveal which emails exist.
  const decoy = hashPassword(randomToken());

  return async (app: FastifyInstance) => {
    /** Lets the sign-in page offer the demo account, but only while the published password is in use. */
    app.get('/auth/options', async () => ({
      demoAccount: config.DEMO_MODE && !config.ADMIN_PASSWORD ? DEMO_ACCOUNT : null,
    }));

    app.post(
      '/auth/login',
      { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
      async (request, reply) => {
        const { email, password } = LoginBody.parse(request.body);
        const { rows } = await sql.query<User & { password_hash: string }>(
          'SELECT id, email, name, role, password_hash FROM users WHERE lower(email) = lower($1)',
          [email],
        );
        const row = rows[0];
        const valid = await verifyPassword(password, row?.password_hash ?? (await decoy));
        if (!row || !valid) {
          throw new HttpError(401, 'invalid_credentials', "That email and password don't match an account");
        }

        const token = randomToken();
        await sql.query('DELETE FROM sessions WHERE expires_at < now()');
        await sql.query(
          `INSERT INTO sessions (token_hash, user_id, expires_at)
           VALUES ($1, $2, now() + make_interval(secs => $3))`,
          [hashToken(token), row.id, SESSION_SECONDS],
        );
        reply.setCookie(COOKIE, token, {
          httpOnly: true,
          sameSite: 'strict',
          secure: config.COOKIE_SECURE,
          path: '/',
          maxAge: SESSION_SECONDS,
        });
        const { password_hash: _, ...user } = row;
        return user satisfies User;
      },
    );
  };
}

export function sessionRoutes({ sql }: Deps) {
  return async (app: FastifyInstance) => {
    app.get('/auth/me', async (request) => request.user);

    app.post('/auth/logout', async (request, reply: FastifyReply) => {
      await sql.query('DELETE FROM sessions WHERE token_hash = $1', [
        hashToken(request.cookies[COOKIE] ?? ''),
      ]);
      return reply.clearCookie(COOKIE, { path: '/' }).code(204).send();
    });
  };
}
