import { describe, expect, it } from 'vitest';
import { withoutUnspentCode } from './authReturn';

describe('withoutUnspentCode', () => {
  it('takes the code off and leaves the rest of the address', () => {
    expect(withoutUnspentCode('https://cbfw.us/?code=abc&sb_flow_id=f1&push=on#/login')).toBe(
      'https://cbfw.us/?push=on#/login',
    );
  });

  it('says nothing about an address with no code', () => {
    expect(withoutUnspentCode('https://cbfw.us/#/home')).toBeNull();
    expect(withoutUnspentCode('https://cbfw.us/#/join?code=abc')).toBeNull();
  });
});
