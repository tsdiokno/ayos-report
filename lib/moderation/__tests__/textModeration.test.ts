import { describe, expect, it } from 'vitest';
import { moderateText } from '../text';

describe('moderateText — civic moderation gatekeeper', () => {
  it('allows legitimate Philippine civic reports while blocking 6-language profanity and shorthand', () => {
    const validSamples = [
      'Deep lubak and sira kalsada near Taft Ave Manila causing heavy traffic',
      'Barado ang kanal at puno ng basura malapit sa tulay sa Bacolod',
      'Bwisit at badtrip na palpak na drainage project kurakot talaga bulok ang aspalto',
    ];
    for (const value of validSamples) {
      expect(moderateText({ field: 'description', value })).toEqual({ ok: true });
    }

    const toxicSamples = [
      'Fuck this stupid street hazard right here',
      'Ptngina sobrang sira na ng daan dito',
      'Ywa kaayo ning lubak sa Cebu city',
      'Pste gid ni nga alagyan sa Iloilo',
      'Uknm nga kalsada dito sa Laoag city',
      'Lintian na lubak sa Naga Bicol area',
    ];
    for (const value of toxicSamples) {
      const res = moderateText({ field: 'description', value });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(['PROFANITY', 'SLUR_OR_THREAT']).toContain(res.code);
    }
  });

  it('blocks PH phone number doxxing and spam/caps/length abuse', () => {
    const phone1 = moderateText({
      field: 'description',
      value: 'Call 0917 123 4567 about the broken streetlight',
    });
    expect(phone1.ok).toBe(false);
    if (!phone1.ok) expect(phone1.code).toBe('DOXXING_PHONE');

    const phone2 = moderateText({
      field: 'comment',
      value: 'Text +639181234567 to complain',
    });
    expect(phone2.ok).toBe(false);
    if (!phone2.ok) expect(phone2.code).toBe('DOXXING_PHONE');

    expect(moderateText({ field: 'description', value: 'Deep pothole' }).ok).toBe(false);
    expect(
      moderateText({ field: 'description', value: 'asdfghjkl broken streetlight near corner' }).ok
    ).toBe(false);
    expect(
      moderateText({ field: 'description', value: 'FIX THIS DEEP POTHOLE ON EDSA RIGHT NOW' }).ok
    ).toBe(false);
  });

  it('blocks official impersonation handles and toxic fix notes while allowing clean inputs', () => {
    for (const handle of ['Admin_Juan', 'DPWH_Official', 'MMDA_Alert', 'AyosReport_Official']) {
      const res = moderateText({ field: 'username', value: handle });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe('IMPERSONATION');
    }

    expect(moderateText({ field: 'username', value: 'QC_Commuter' })).toEqual({ ok: true });
    expect(moderateText({ field: 'username', value: 'ywa_user' }).ok).toBe(false);
    expect(moderateText({ field: 'comment', value: 'Repaved with fresh asphalt' })).toEqual({
      ok: true,
    });
    expect(moderateText({ field: 'comment', value: 'qwertyuiop' }).ok).toBe(false);
  });
});
