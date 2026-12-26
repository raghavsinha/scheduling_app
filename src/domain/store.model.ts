import { ISOTimestamp, UUID } from './common.types';

export interface Store {
  id: UUID;
  name: string;
  ownerUserId: UUID;
  createdAt: ISOTimestamp;
  /** IANA time zone, e.g. America/Chicago. */
  timeZone: string;
  coverApprovalRequired: boolean;
}
