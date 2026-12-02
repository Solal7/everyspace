// POST /api/receipt-extract. The work is in api/_lib/receipt-extract.js.
import { createHandler } from './_lib/handler.js';
import * as feature from './_lib/receipt-extract.js';

export default createHandler('receipt-extract', feature);
