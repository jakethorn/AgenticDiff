export interface AccountRecord {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'member';
  strictVerified: boolean;
  normalizedAt: string;
}

export interface AccountStore {
  save(record: AccountRecord): Promise<string>;
}
