import { AgencyId, BlameAggregate, UrbanReport } from '../types';
import { AGENCIES } from '../agencies';

/**
 * Calculates aggregated blame metrics across all government agencies,
 * including resolution counts.
 */
export function calculateBlameAggregates(reports: UrbanReport[]): BlameAggregate[] {
  const agencyKeys = Object.keys(AGENCIES) as AgencyId[];

  const map: Record<
    AgencyId,
    {
      totalReports: number;
      totalUpvotes: number;
      totalResolved: number;
      criticalReportsCount: number;
      categoryCounts: Record<string, number>;
    }
  > = {} as Record<
    AgencyId,
    {
      totalReports: number;
      totalUpvotes: number;
      totalResolved: number;
      criticalReportsCount: number;
      categoryCounts: Record<string, number>;
    }
  >;

  agencyKeys.forEach((key) => {
    map[key] = {
      totalReports: 0,
      totalUpvotes: 0,
      totalResolved: 0,
      criticalReportsCount: 0,
      categoryCounts: {},
    };
  });

  reports.forEach((rep) => {
    const target = map[rep.primaryAgency] || map['LGU_BARANGAY'];
    target.totalReports += 1;
    target.totalUpvotes += rep.verificationsCount || 0;
    if (rep.isLikelyFixed || rep.status === 'resolved') {
      target.totalResolved += 1;
    }
    if (rep.severity === 'critical') {
      target.criticalReportsCount += 1;
    }
    target.categoryCounts[rep.category] = (target.categoryCounts[rep.category] || 0) + 1;
  });

  const maxUpvotes = Math.max(...Object.values(map).map((m) => m.totalUpvotes), 1);

  return agencyKeys
    .map((key) => {
      const data = map[key];
      const topCategories = Object.entries(data.categoryCounts)
        .map(([cat, count]) => ({ category: cat as UrbanReport['category'], count }))
        .sort((a, b) => b.count - a.count);

      const baseScore = Math.round((data.totalUpvotes / maxUpvotes) * 85);
      const criticalBonus = Math.min(15, data.criticalReportsCount * 5);
      const resolvedRelief = Math.min(20, data.totalResolved * 5);
      const neglectScore =
        data.totalReports > 0
          ? Math.max(0, Math.min(99, baseScore + criticalBonus - resolvedRelief))
          : 0;

      return {
        agencyId: key,
        agencyInfo: AGENCIES[key],
        totalReports: data.totalReports,
        totalUpvotes: data.totalUpvotes,
        totalResolved: data.totalResolved,
        criticalReportsCount: data.criticalReportsCount,
        topCategories,
        neglectScore,
      };
    })
    .sort((a, b) => b.totalUpvotes - a.totalUpvotes);
}
