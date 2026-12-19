'use client';

import React from 'react';
import { HelpCircle } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalBody, ModalTitle } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';

interface FaqItem {
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    question: `What is ${APP_NAME}?`,
    answer:
      `${APP_NAME} is a free app that lets people in the Philippines report problems with public infrastructure. Users can document local problems, such as potholes, broken streetlights, or blocked drains. The app also helps users contact the correct government offices.`,
  },
  {
    question: `Why should I use ${APP_NAME}? Do local government units (LGUs) not already have this?`,
    answer:
      `${APP_NAME} is much easier to use than other systems. You do not need to fill in forms or write the report yourself. You upload an image, and the app completes the report details for you. The app works across different cities, agencies, and problem types, so you do not need to find the correct agency or email address. It also sends follow-ups and monitors progress by combining agency replies with updates from people at the location. The app is fast, secure, private, and easy to install.`,
  },
  {
    question: `Is ${APP_NAME} an official government app?`,
    answer:
      `No. ${APP_NAME} is an independent, non-official tool. It helps government agencies and local communities, but it does not replace them.`,
  },
  {
    question: 'Will a report in this app get the problem repaired?',
    answer:
      `Yes, it is more likely. The app sends your report directly to the correct agency in the required format through their official channels. This gives the agency all the data it needs to do the repair. After you send a report, the app also lets you call or contact the agency immediately.`,
  },
  {
    question: `Is ${APP_NAME} free? Are there limits on use?`,
    answer:
      `Yes, ${APP_NAME} is free to use. Because it is an independent project with limited resources, we can sometimes limit use to keep the service online. To help ${APP_NAME} grow and do more, use the app regularly and tell other people about it.`,
  },
  {
    question: 'Must I make an account?',
    answer:
      `No. ${APP_NAME} protects your privacy. You can use the app without an account and without sharing personal data.`,
  },
  {
    question: 'Are the data and report status always accurate?',
    answer:
      'No. Because the reports come from the public, we cannot make sure that the data is 100% accurate. We use models to estimate activity, progress, and completion from user updates. Use these statuses as estimates only, not as official government records.',
  },
  {
    question: 'Where can I send comments, problem reports, or suggestions?',
    answer:
      `Go to the ${APP_NAME} GitHub repository to open an issue or send suggestions.`,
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
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close FAQ">
        <ModalTitle icon={HelpCircle}>Frequently Asked Questions</ModalTitle>
      </ModalHeader>

      <ModalBody padding="compact" space="xs">
        {FAQ_ITEMS.map((item) => (
          <section
            key={item.question}
            className="bg-stone-50 border border-stone-200 rounded-modal-card squircle p-4 space-y-1.5 shadow-2xs"
          >
            <h3 className="text-xs sm:text-sm font-black text-stone-950 leading-snug">
              {item.question}
            </h3>
            <p className="text-xs sm:text-[13px] text-stone-700 leading-relaxed">
              {item.answer}
            </p>
          </section>
        ))}
      </ModalBody>
    </ModalShell>
  );
};
