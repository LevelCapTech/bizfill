import { createMockVerifier } from './mock.js';
import { createTwilioVerifier } from './twilio.js';

export function buildVerifier(env = process.env) {
  switch (env.PHONE_VERIFIER || 'mock') {
    case 'mock': return createMockVerifier();
    case 'twilio': return createTwilioVerifier({
      accountSid: env.TWILIO_ACCOUNT_SID, authToken: env.TWILIO_AUTH_TOKEN,
      from: env.TWILIO_FROM_NUMBER, publicBaseUrl: env.PUBLIC_BASE_URL,
    });
    default: throw new Error(`未知の PHONE_VERIFIER: ${env.PHONE_VERIFIER}`);
  }
}
