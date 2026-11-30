import { Router } from 'express';
import * as apiController from '../controllers/apiController.js';
import * as cartController from '../controllers/cartController.js';
import { apiWriteLimiter, subscribeLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validate.js';
import {
  addToCartSchema,
  freightQuoteSchema,
  manifestSearchSchema,
  setQuantitySchema,
  subscribeSchema,
} from '../validators/schemas.js';

const router = Router();

router.get('/cart/summary', cartController.summary);
router.post('/cart/items', apiWriteLimiter, validate(addToCartSchema), cartController.addItem);
router.patch('/cart/items/:lotNumber', apiWriteLimiter, validate(setQuantitySchema), cartController.setQuantity);
router.delete('/cart/items/:lotNumber', apiWriteLimiter, cartController.removeItem);

router.post('/freight/quote', apiWriteLimiter, validate(freightQuoteSchema), apiController.freightQuote);
router.post('/freight/lock', apiWriteLimiter, validate(freightQuoteSchema), apiController.freightLock);

router.get('/manifests/search', validate(manifestSearchSchema, 'query'), apiController.manifestSearch);
router.post('/subscribers', subscribeLimiter, validate(subscribeSchema), apiController.subscribe);

export default router;
