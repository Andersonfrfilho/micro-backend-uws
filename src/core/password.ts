// Resolved once at module init — zero per-call overhead.
// Production (oven/bun Dockerfile): uses Bun.password natively.
// Dev container (node:22-slim + tsx): falls back to bcryptjs.
const isBun = typeof (globalThis as any).Bun !== 'undefined';

export const password = {
  hash: isBun
    ? (plain: string): Promise<string> =>
        (globalThis as any).Bun.password.hash(plain, { algorithm: 'bcrypt', cost: 10 })
    : async (plain: string): Promise<string> => {
        const { hash } = await import('bcryptjs');
        return hash(plain, 10);
      },

  verify: isBun
    ? (plain: string, hashed: string): Promise<boolean> =>
        (globalThis as any).Bun.password.verify(plain, hashed)
    : async (plain: string, hashed: string): Promise<boolean> => {
        const { compare } = await import('bcryptjs');
        return compare(plain, hashed);
      },
};
