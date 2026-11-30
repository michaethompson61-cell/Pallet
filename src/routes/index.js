import { Router } from 'express';
import accountRoutes from './accountRoutes.js';
import apiRoutes from './apiRoutes.js';
import manifestRoutes from './manifestRoutes.js';
import pageRoutes from './pageRoutes.js';
import shopRoutes from './shopRoutes.js';

const router = Router();

router.use('/api', apiRoutes);
router.use('/manifests', manifestRoutes);
router.use(shopRoutes);
router.use(accountRoutes);
router.use(pageRoutes);

export default router;
