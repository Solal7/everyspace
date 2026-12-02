// POST /api/recommend. The work is in api/_lib/recommend.js.
import { createHandler } from './_lib/handler.js';
import * as feature from './_lib/recommend.js';

export default createHandler('recommend', feature);
