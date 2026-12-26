import { Router } from 'express';
import { documentRoute } from '../openapi.js';
import { limitByIp } from '../rate-limit.js';
import { createEvalActors, evalActorsResponse, evalActorsSchema } from './service.js';

/** Only called when EVAL_MODE is on, so the routes and their docs do not exist otherwise. */
export function evalRouter() {
  const router = Router();

  documentRoute({
    method: 'post',
    path: '/api/eval/actors',
    tag: 'Evaluation',
    summary: 'Create test riders, restaurants and customers with tokens',
    description: 
      'Restaurants get a sample menu and customers a delivery address close to `near`. ' +
      'Riders start online close to `near` and go offline after 60 seconds without a location ping.',
    body: evalActorsSchema,
    status: 201,
    response: evalActorsResponse,
  });
  router.post('/actors', limitByIp('eval'), async (req, res) => {
    res.status(201).json(await createEvalActors(evalActorsSchema.parse(req.body)));
  });

  return router;
}
