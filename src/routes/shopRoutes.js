import { Router } from 'express';
import * as cartController from '../controllers/cartController.js';
import * as checkoutController from '../controllers/checkoutController.js';
import * as quickOrderController from '../controllers/quickOrderController.js';
import { noStore } from '../middleware/noStore.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

router.use(noStore);

router.get('/wholesale-cart', cartController.page);

router.get('/quick-order', quickOrderController.show);
router.post('/quick-order', quickOrderController.submit);

router.get('/checkout', requireAuth, checkoutController.showCheckout);
router.post('/checkout', requireAuth, checkoutController.placeOrder);
router.get('/orders/:orderNumber', requireAuth, checkoutController.showOrder);

export default router;
