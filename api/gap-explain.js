// POST /api/gap-explain. The work is in api/_lib/gap-explain.js.
import { createHandler } from './_lib/handler.js';
import * as feature from './_lib/gap-explain.js';

export default createHandler('gap-explain', feature);
