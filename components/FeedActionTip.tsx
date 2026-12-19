import React from 'react';
import { FEED_ACTION_TIP } from '@/lib/brand';

/**
 * The feed onboarding sentence shared by `FeedTipNote` and `ExploreEmptyState`. The two
 * action labels are bold so the copy reads as instructions for real controls on the feed.
 */
export const FeedActionTip: React.FC = () => (
  <>
    {FEED_ACTION_TIP.lead}
    <strong className="font-bold text-stone-800">{FEED_ACTION_TIP.sawThisToo}</strong>
    {FEED_ACTION_TIP.middle}
    <strong className="font-bold text-stone-800">{FEED_ACTION_TIP.report}</strong>
    {FEED_ACTION_TIP.tail}
  </>
);

FeedActionTip.displayName = 'FeedActionTip';
