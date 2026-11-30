import { Router } from 'express';
import * as accountController from '../controllers/accountController.js';
import { noStore } from '../middleware/noStore.js';
import { accountLimiter, authLimiter } from '../middleware/rateLimiters.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

router.use(noStore);

router.get('/reseller-account', accountController.show);
router.post('/reseller-account/login', authLimiter, accountController.login);
router.post('/reseller-account/register', authLimiter, accountController.register);
router.post('/reseller-account/logout', requireAuth, accountController.logout);

router.get('/reseller-account/edit', requireAuth, accountController.showEdit);
router.post('/reseller-account/edit', requireAuth, accountLimiter, accountController.updateProfile);
router.post('/reseller-account/password', requireAuth, accountLimiter, accountController.changePassword);
router.post('/reseller-account/delete', requireAuth, accountLimiter, accountController.deleteAccount);

export default router;
