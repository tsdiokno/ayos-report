'use client';

import React from 'react';
import { HelpCircle } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: `What is ${APP_NAME}?`,
    answer:
      'A free, crowdsourced civic infrastructure reporting app for the Philippines. It encourages civic participation by letting citizens document local issues (like potholes, broken streetlights, or clogged drains) and easily reach the right government offices.',
  },
  {
    question: `Is ${APP_NAME} an official government app?`,
    answer:
      `No. ${APP_NAME} is an independent, non-official tool built to support government agencies and communities—not replace them.`,
  },
  {
    question: 'Will posting here get the issue fixed?',
    answer:
      `Logging a report builds public visibility, but calling the government directly is still the most effective action. ${APP_NAME} includes a built-in directory of relevant agency and LGU hotlines so you can follow up immediately. (For life-threatening emergencies, always call 911.)`,
  },
  {
    question: `Is ${APP_NAME} free? Are there usage limits?`,
    answer:
      `Yes, ${APP_NAME} is completely free to use. Because it is an independent project currently running on limited resources, usage may occasionally be capped to keep the service online and sustainable. If you want to see ${APP_NAME} grow and do more, participate actively and help spread the word!`,
  },
  {
    question: 'Do I need to create an account?',
    answer:
      `No. ${APP_NAME} respects your privacy—you can participate without signing up or sharing personal details.`,
  },
  {
    question: 'Is the information and report status always accurate?',
    answer:
      'No. Because reports are crowdsourced, we cannot guarantee 100% accuracy. We use reasonable models to infer activity, progress, and resolution based on community updates—treat statuses as estimates, not official government records.',
  },
  {
    question: 'Where can I send feedback, bug reports, or suggestions?',
    answer:
      `Head over to the ${APP_NAME} GitHub repository to open an issue or submit suggestions.`,
  },
];

interface FaqModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const FaqModal: React.FC<FaqModalProps> = ({ isOpen, onClose }) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="sm:max-w-2xl"
      bgClass="bg-stone-100"
      ariaLabelledBy="faq-modal-title"
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close FAQ">
        <div className="flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-yellow-600" />
          <h2 id="faq-modal-title" className="text-base font-bold text-stone-950">
            Frequently Asked Questions
          </h2>
        </div>
      </ModalHeader>

      <div className="overflow-y-auto p-3 sm:p-5 flex-1 space-y-2.5 sm:space-y-3">
        {FAQ_ITEMS.map((item) => (
          <section
            key={item.question}
            className="bg-stone-50 border border-stone-200 rounded-xl p-4 space-y-1.5 shadow-2xs"
          >
            <h3 className="text-xs sm:text-sm font-black text-stone-950 leading-snug">
              {item.question}
            </h3>
            <p className="text-xs sm:text-[13px] text-stone-700 leading-relaxed">
              {item.answer}
            </p>
          </section>
        ))}
      </div>
    </ModalShell>
  );
};
