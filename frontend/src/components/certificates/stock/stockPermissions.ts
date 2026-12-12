/**
 * What each role may do on the certificate Stock screen (docs/ARCHITECTURE.md
 * §74) - the same rules the server enforces, used only to hide what a role
 * can't use: owner/admin receive; the office hands out, returns and prints
 * DL 803; only the owner marks forms lost or stolen; a viewer only reads.
 */
export interface StockPermissions {
  canReceive: boolean;
  canHandOut: boolean;
  canMarkLost: boolean;
  canPrintDl803: boolean;
}

export const stockPermissionsFor = (role: string | undefined): StockPermissions => ({
  canReceive: role === 'owner' || role === 'admin',
  canHandOut: role === 'owner' || role === 'admin' || role === 'staff',
  canMarkLost: role === 'owner',
  canPrintDl803: role === 'owner' || role === 'admin' || role === 'staff',
});
