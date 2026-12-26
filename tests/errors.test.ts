import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler } from '../src/errors.js';

const app = express();
app.get('/zod', () => {
  z.object({ lat: z.number() }).parse({ lat: 'north' });
});
app.get('/crash', async () => {
  throw new Error('secret detail');
});
app.use(errorHandler);

it('turns validation failures into 400 with field details', async () => {
  const res = await request(app).get('/zod').expect(400);
  expect(res.body.error.code).toBe('VALIDATION_ERROR');
  expect(res.body.error.details[0].path).toBe('lat');
});

it('does not leak internal error messages', async () => {
  const res = await request(app).get('/crash').expect(500);
  expect(res.body.error.code).toBe('INTERNAL_ERROR');
  expect(res.text).not.toContain('secret detail');
});
