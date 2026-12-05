import { createApp } from '../server.ts';

// Vercel Serverless Function entrypoint forwarding all /api/* requests to Express.
const app = createApp();

export default app;
