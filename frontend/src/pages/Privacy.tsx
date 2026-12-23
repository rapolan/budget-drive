import React from 'react';
import { Link } from 'react-router-dom';
import { Car, ArrowLeft } from 'lucide-react';
import { PRIVACY_CONTENT } from '@/content/legalContent';

export const PrivacyPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-gradient-to-br from-accent-soft to-appbg py-12 px-4">
      <div className="w-full max-w-2xl mx-auto">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-accent-soft rounded-2xl shadow-lg mb-4">
            <Car className="h-8 w-8 text-primary" />
          </div>
          <h1 className="text-2xl font-bold text-tx-primary">Privacy Policy</h1>
        </div>

        <div className="bg-surface rounded-2xl shadow-xl p-8 space-y-6">
          {PRIVACY_CONTENT.map((section, index) => (
            <div key={index}>
              <h2 className="text-sm font-semibold text-tx-primary mb-1">{section.heading}</h2>
              <p className="text-sm text-tx-secondary leading-relaxed">{section.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 text-center">
          <Link to="/signup" className="inline-flex items-center gap-1 text-sm text-primary hover:text-primary font-medium">
            <ArrowLeft className="h-4 w-4" />
            Back to signup
          </Link>
        </div>

        <p className="text-center text-sm text-tx-muted mt-8">Budget Drive Protocol</p>
      </div>
    </div>
  );
};

export default PrivacyPage;
