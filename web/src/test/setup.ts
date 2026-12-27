import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
afterEach(cleanup);
import { saveTiming } from '@/modules/schedules/editor';
// The builder saves a moment after editing pauses; keep that moment short in tests.
Object.assign(saveTiming, { quietMs: 20, maxWaitMs: 100, retryMs: 50 });
