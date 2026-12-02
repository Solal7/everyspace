// POST /api/competitors. The work is in api/_lib/competitors.js.
import { createHandler } from './_lib/handler.js';
import * as feature from './_lib/competitors.js';

export default createHandler('competitors', feature);
