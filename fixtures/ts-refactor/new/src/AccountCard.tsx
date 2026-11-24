import React from 'react';
import type { AccountRecord } from './types.js';

export const AccountCard: React.FC<{ account: AccountRecord }> = ({ account }) => {
  return (
    <div className="account-card">
      <h3>{account.displayName}</h3>
      <span>{account.email}</span>
      <span className="role">{account.role}</span>
      {account.strictVerified && <span className="verified-pill">Verified</span>}
    </div>
  );
};
