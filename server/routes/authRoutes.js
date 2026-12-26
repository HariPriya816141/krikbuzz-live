import { Router } from 'express';

export default function authRoutes(controller) {
  const router = Router();
  router.post('/signup', controller.signup);
  router.post('/login', controller.login);
  return router;
}
