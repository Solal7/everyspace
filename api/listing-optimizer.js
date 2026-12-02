// POST /api/listing-optimizer. The work is in api/_lib/listing-optimizer.js.
import { createHandler } from './_lib/handler.js';
import * as feature from './_lib/listing-optimizer.js';

export default createHandler('listing-optimizer', feature);
