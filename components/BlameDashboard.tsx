'use client';

import React, { useState } from 'react';
import { BlameAggregate, AgencyInfo } from '@/lib/types';
import { CATEGORY_LABELS } from '@/lib/agencies';
import { Phone, ArrowRight, ShieldCheck, CheckCircle2, ArrowUp, Eye } from 'lucide-react';
import { AgencyContactModal } from './AgencyContactModal';
import { Button } from './Button';

interface BlameDashboardProps {
  aggregates: BlameAggregate[];
  onFilterByAgency: (agencyId: string) => void;
}

export const BlameDashboard: React.FC<BlameDashboardProps> = ({
  aggregates,
  onFilterByAgency,
}) => {
  const [selectedAgencyForContact, setSelectedAgencyForContact] = useState<AgencyInfo | null>(null);

  const totalSubmissions = aggregates.reduce((acc, curr) => acc + curr.totalReports, 0);
  const totalUpvotes = aggregates.reduce((acc, curr) => acc + (curr.totalUpvotes || 0), 0);
  const totalResolved = aggregates.reduce((acc, curr) => acc + (curr.totalResolved || 0), 0);
  const worstAgency = aggregates[0];

  return (
    <div className="space-y-6">
      {/* Intro & Metrics Header */}
      <div className="w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden shadow-2xs border-y sm:border border-stone-200 p-4 sm:p-6">
        <div className="max-w-2xl">
          <h1 className="text-xl sm:text-2xl font-black text-stone-950 tracking-tight">
            Agency Summary
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-stone-600">
            Reports, community upvotes, and verified fixes grouped by responsible agency.
          </p>
        </div>

        {/* 4-KPI Metric Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5 pt-4 border-t border-stone-200/70">
          <div className="bg-stone-100 p-3.5 rounded-xl border border-stone-200">
            <div className="text-[11px] font-semibold text-stone-500 mb-0.5">Total Reports</div>
            <div className="text-xl sm:text-2xl font-black text-stone-950 tabular-nums" suppressHydrationWarning>
              {totalSubmissions.toLocaleString()}
            </div>
            <div className="text-[10px] text-stone-500 mt-0.5">submitted</div>
          </div>

          <div className="bg-yellow-50/70 p-3.5 rounded-xl border border-yellow-200/80">
            <div className="text-[11px] font-semibold text-yellow-900 mb-0.5">Community Upvotes</div>
            <div className="text-xl sm:text-2xl font-black text-stone-950 tabular-nums flex items-center gap-1" suppressHydrationWarning>
              <ArrowUp className="w-4 h-4 inline stroke-[3] text-yellow-600" />
              <span>{totalUpvotes.toLocaleString()}</span>
            </div>
            <div className="text-[10px] text-yellow-800 mt-0.5">recorded</div>
          </div>

          <div className="bg-positive-50 p-3.5 rounded-xl border border-positive-200">
            <div className="text-[11px] font-semibold text-positive-700 mb-0.5">Issues Fixed</div>
            <div className="text-xl sm:text-2xl font-black text-stone-950 tabular-nums flex items-center gap-1" suppressHydrationWarning>
              <CheckCircle2 className="w-4 h-4 inline text-positive" />
              <span>{totalResolved.toLocaleString()}</span>
            </div>
            <div className="text-[10px] text-positive-600 mt-0.5">verified by citizens</div>
          </div>

          <div className="bg-danger-50 p-3.5 rounded-xl border border-danger-200">
            <div className="text-[11px] font-semibold text-danger-700 mb-0.5">Most Upvoted</div>
            <div className="text-base sm:text-lg font-black text-danger-800 truncate mt-0.5">
              {totalSubmissions > 0 && worstAgency ? worstAgency.agencyInfo.code : '—'}
            </div>
            <div className="text-[10px] text-danger-600 truncate" suppressHydrationWarning>
              {totalSubmissions > 0 && worstAgency
                ? `${worstAgency.totalUpvotes.toLocaleString()} upvotes`
                : 'No reports'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Aggregated Table */}
      <div className="w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden shadow-2xs border-y sm:border border-stone-200">
        <div className="p-4 sm:p-5 border-b border-stone-200/70 flex items-center justify-between">
          <div>
            <h2 className="text-sm sm:text-base font-bold text-stone-950">
              Agency Breakdown
            </h2>
            <p className="text-xs text-stone-500">
              Ordered by total upvotes and open reports
            </p>
          </div>
        </div>

        {/* Lightweight Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-stone-100 text-stone-600 font-bold text-[11px] uppercase border-b border-stone-200">
              <tr>
                <th className="py-3 px-4">Rank</th>
                <th className="py-3 px-4">Agency</th>
                <th className="py-3 px-4 text-right">Reports</th>
                <th className="py-3 px-4 text-right">Upvotes</th>
                <th className="py-3 px-4 text-right">Fixed</th>
                <th className="py-3 px-4 hidden md:table-cell">Top Categories</th>
                <th className="py-3 px-4 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200/70 text-stone-900">
              {aggregates.map((agg, idx) => (
                <tr
                  key={agg.agencyId}
                  className="hover:bg-stone-100/70 transition-colors"
                >
                  {/* Rank */}
                  <td className="py-3.5 px-4 tabular-nums">
                    {idx === 0 ? (
                      <span className="font-black bg-danger text-white px-2 py-0.5 rounded-md text-[11px]">
                        #1
                      </span>
                    ) : (
                      <span className="font-bold text-stone-500 text-xs">
                        #{idx + 1}
                      </span>
                    )}
                  </td>

                  {/* Agency info */}
                  <td className="py-3.5 px-4">
                    <div className="font-bold text-stone-950 flex items-center gap-2">
                      <span>{agg.agencyInfo.shortName}</span>
                      <span className="text-xs text-stone-500 font-normal">({agg.agencyInfo.code})</span>
                    </div>
                  </td>

                  {/* Submissions Count */}
                  <td className="py-3.5 px-4 text-right font-bold tabular-nums text-stone-700">
                    {agg.totalReports}
                  </td>

                  {/* Total Upvotes / Attention */}
                  <td className="py-3.5 px-4 text-right font-black tabular-nums text-stone-950" suppressHydrationWarning>
                    {agg.totalUpvotes.toLocaleString()}
                  </td>

                  {/* Total Resolved */}
                  <td className="py-3.5 px-4 text-right font-bold tabular-nums text-stone-700">
                    {agg.totalResolved || 0}
                  </td>

                  {/* Top Recurring Issue Categories */}
                  <td className="py-3.5 px-4 hidden md:table-cell text-xs text-stone-600">
                    <div className="flex flex-col gap-0.5">
                      {agg.topCategories.slice(0, 2).map((tc) => (
                        <span key={tc.category}>
                          {CATEGORY_LABELS[tc.category]?.label || tc.category} ({tc.count})
                        </span>
                      ))}
                      {agg.topCategories.length === 0 && (
                        <span className="text-stone-400">No reports</span>
                      )}
                    </div>
                  </td>

                  {/* Action Buttons */}
                  <td className="py-3.5 px-4 text-center">
                    <Button
                      variant="default"
                      size="xs"
                      shape="square"
                      onClick={() => onFilterByAgency(agg.agencyId)}
                      className="group px-3 py-1.5 mx-auto whitespace-nowrap"
                    >
                      <span>View</span>
                      <ArrowRight className="w-3 h-3 text-stone-800" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Grid of Agency Profiles & Hotlines */}
      <div>
        <h2 className="text-base font-bold text-stone-950 mb-3">
          Agency Directory & Hotlines
        </h2>
        
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {aggregates.map((agg) => (
            <div
              key={agg.agencyId}
              className="w-full bg-stone-50 rounded-none sm:rounded-xl overflow-hidden shadow-2xs p-4 sm:p-5 flex flex-col justify-between border-y sm:border border-stone-200 transition-all"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-sm sm:text-base text-stone-950">
                      {agg.agencyInfo.fullName}
                    </h3>
                    <div className="text-xs text-stone-600 font-bold mt-0.5">
                      {agg.agencyInfo.code}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs text-stone-950 font-black tabular-nums flex items-center justify-end gap-1">
                      <ArrowUp className="w-3.5 h-3.5 stroke-[3] text-yellow-600" />
                      <span>{agg.totalUpvotes.toLocaleString()} upvotes</span>
                    </div>
                    <div className="text-[10px] text-stone-500">
                      {agg.totalReports} reports · {agg.totalResolved || 0} fixed
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Hotline Action */}
              <div className="mt-4 pt-3 border-t border-stone-200/70 flex items-center justify-between gap-2">
                <div className="text-xs min-w-0">
                  <span className="text-stone-500 text-[10px] block">Hotline:</span>
                  <span className="font-bold text-stone-950 tabular-nums">{agg.agencyInfo.hotline}</span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="default"
                    size="icon-sm"
                    shape="square"
                    onClick={() => setSelectedAgencyForContact(agg.agencyInfo)}
                    title={`Contact ${agg.agencyInfo.code}`}
                    aria-label={`Contact ${agg.agencyInfo.code}`}
                  >
                    <Phone className="w-4 h-4 text-stone-800" />
                  </Button>

                  <Button
                    variant="default"
                    size="icon-sm"
                    shape="square"
                    onClick={() => onFilterByAgency(agg.agencyId)}
                    title={`View ${agg.totalReports} reports`}
                    aria-label={`View ${agg.totalReports} reports for ${agg.agencyInfo.code}`}
                  >
                    <Eye className="w-4 h-4" />
                  </Button>
                </div>
              </div>

            </div>
          ))}
        </div>
      </div>

      {/* Citizen Escalation Note */}
      <div className="bg-yellow-50 rounded-none sm:rounded-xl p-4 text-xs text-stone-800 flex items-start gap-3 shadow-2xs border-0">
        <ShieldCheck className="w-5 h-5 text-yellow-700 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong className="text-stone-950 font-bold">8888 Hotline:</strong> Reference the Issue ID when escalating unresolved issues to the <strong className="text-stone-950 font-black">8888 Citizens Complaint Hotline</strong>.
        </div>
      </div>

      {/* Agency Contact Now Modal */}
      {selectedAgencyForContact && (
        <AgencyContactModal
          isOpen={Boolean(selectedAgencyForContact)}
          onClose={() => setSelectedAgencyForContact(null)}
          agency={selectedAgencyForContact}
        />
      )}
    </div>
  );
};
