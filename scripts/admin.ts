import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { randomUUID } from 'node:crypto';
import { settings, EVAL_FLEET } from '../src/config.js';
const app = Fastify();
await app.register(jwt, { secret: settings().jwt });
console.log(
  app.jwt.sign(
    { role: 'admin', fleet: EVAL_FLEET, sub: randomUUID() },
    { iss: 'tomato-relay', expiresIn: '1h' },
  ),
);
await app.close();
