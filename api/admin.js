// GET /api/admin?view=summary|accounts|account|export. Everything is in api/_lib/admin.js. Anyone who is not the owner gets a plain 404.
import { createAdminHandler } from './_lib/admin.js';

export default createAdminHandler();
