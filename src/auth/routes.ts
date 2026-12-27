import { Router } from 'express';
import { documentRoute } from '../openapi.js';
import { limitByIp, limitLogin } from '../rate-limit.js';
import { loginSchema, registerSchema, sessionSchema, updateUserSchema, userSchema } from './schemas.js';
import { getUser, login, register, updateUser } from './service.js';
import { currentUser, requireAuth } from './tokens.js';

export const authRouter = Router();

documentRoute({
  method: 'post',
  path: '/api/auth/register',
  tag: 'Auth',
  summary: 'Create a customer, restaurant or rider account',
  body: registerSchema,
  status: 201,
  response: sessionSchema,
  errors: { 409: 'The email is already used' },
});
authRouter.post('/register', limitByIp('auth'), async (req, res) => {
  res.status(201).json(await register(registerSchema.parse(req.body)));
});

documentRoute({
  method: 'post',
  path: '/api/auth/login',
  tag: 'Auth',
  summary: 'Get a token for an existing account',
  body: loginSchema,
  response: sessionSchema,
  errors: { 401: 'The email or password is wrong', 403: 'The account has another role than the one sent' },
});
authRouter.post('/login', limitLogin, async (req, res) => {
  const { email, password, role } = loginSchema.parse(req.body);
  res.json(await login(email, password, role));
});

documentRoute({
  method: 'get',
  path: '/api/auth/me',
  tag: 'Auth',
  summary: 'Get the account that owns the token',
  auth: true,
  response: userSchema,
});
authRouter.get('/me', requireAuth(), async (_req, res) => {
  res.json(await getUser(currentUser(res).id));
});

documentRoute({
  method: 'patch',
  path: '/api/auth/me',
  tag: 'Auth',
  summary: 'Change your name or phone number',
  auth: true,
  body: updateUserSchema,
  response: userSchema,
});
authRouter.patch('/me', requireAuth(), async (req, res) => {
  res.json(await updateUser(currentUser(res).id, updateUserSchema.parse(req.body)));
});
