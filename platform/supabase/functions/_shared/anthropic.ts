// Where the Claude Messages API lives and which API version every function here speaks. Kept in a file of its own so a function
// that needs only these (photo labels) does not pull in the assistant's other files when it is deployed.
export const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_VERSION = '2026-10-21';
