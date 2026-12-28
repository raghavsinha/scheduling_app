import { ISOTimestamp, UUID } from './common.types';
import { User } from './user.model';
import { WorkType } from './work-type.model';
export type UserType = 'ADMIN' | 'EMPLOYEE';
export interface StoreUser {
  storeId: UUID;
  userId: UUID;
  userType: UserType;
  joinedAt: ISOTimestamp;
  archivedAt: ISOTimestamp | null;
  /** Whether they've created their account yet (an invited person hasn't until they sign up). */
  signedUp: boolean;
  /** Their colour in this store, "#rrggbb" (the week's spreadsheet view). */
  color: string;
  user: User;
  workTypes: WorkType[];
}
