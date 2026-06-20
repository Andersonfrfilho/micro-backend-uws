import { z } from 'zod';

export const createUserSchema = z.object({
  name: z.string().min(1, 'Name is required').max(255),
  lastName: z.string().min(1, 'Last name is required').max(255),
  cpf: z.string().min(11, 'CPF must have 11 digits').max(14),
  rg: z.string().min(1, 'RG is required').max(20),
  email: z.string().email('Invalid email'),
  password: z.string().min(8, 'Password must have at least 8 characters'),
  gender: z.enum(['male', 'female', 'other', 'prefer_not_to_say']),
  birthDate: z.coerce.date(),
  details: z.record(z.unknown()).optional(),
  phone: z
    .object({
      number: z.string().min(1),
      type: z.string().min(1),
    })
    .optional(),
  address: z
    .object({
      street: z.string().min(1),
      number: z.string().optional(),
      city: z.string().min(1),
      state: z.string().length(2),
      zipCode: z.string().min(8).max(10),
      country: z.string().optional(),
    })
    .optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export const createUserResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  lastName: z.string(),
  email: z.string(),
  cpf: z.string(),
  active: z.boolean(),
  createdAt: z.date(),
});

export type CreateUserResponse = z.infer<typeof createUserResponseSchema>;
