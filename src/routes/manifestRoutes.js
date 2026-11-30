import { Router } from 'express';
import * as manifestController from '../controllers/manifestController.js';

const router = Router();

router.get('/', manifestController.page);
router.get('/today.csv', manifestController.todayCsv);
router.get('/today.pdf', manifestController.todayPdf);
router.get('/lots/:lotNumber/preview', manifestController.preview);
router.get('/lots/:lotNumber/csv', manifestController.lotCsv);
router.get('/lots/:lotNumber/pdf', manifestController.lotPdf);

export default router;
