import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SHEETS_SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function initGoogleWorkspaceAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthCleared?: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onAuthCleared?.();
    }
  });
}

export async function signInWithGoogleSheets(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Token akses Google Sheets tidak diperoleh dari autentikasi Google.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export async function signOutGoogleSheets(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export async function createAcademicSpreadsheet(
  accessToken: string,
  title: string,
  sheetNames: string[]
): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: sheetNames.map((name) => ({
        properties: { title: name },
      })),
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || 'Gagal membuat Google Spreadsheet baru.');
  }

  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl: data.spreadsheetUrl,
  };
}

export function extractSpreadsheetId(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : trimmed;
}

export async function testGoogleSheetConnection(
  accessToken: string,
  spreadsheetId: string
): Promise<{ title: string; spreadsheetUrl: string; sheetTitles: string[] }> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanId)}?fields=properties.title,spreadsheetUrl,sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      data?.error?.message || 'Gagal terhubung ke Google Spreadsheet eksternal.'
    );
  }
  return {
    title: data?.properties?.title || cleanId,
    spreadsheetUrl:
      data?.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/edit`,
    sheetTitles: (data?.sheets || [])
      .map((s: any) => s?.properties?.title)
      .filter(Boolean),
  };
}

export async function syncAll22SheetsToGoogle(
  accessToken: string,
  spreadsheetId: string,
  sheetsPayload: Record<string, Array<Array<string | number>>>,
  onlySheetNames?: string[]
): Promise<{
  updatedSheets: number;
  totalCells: number;
  spreadsheetTitle: string;
  sheetDetails: Array<{ name: string; rows: number }>;
}> {
  const cleanId = extractSpreadsheetId(spreadsheetId);
  // 1. Fetch existing tabs so we never assume "Sheet1" or fail on missing tabs
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanId)}?fields=properties.title,sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  const metaData = await metaRes.json();
  if (!metaRes.ok) {
    throw new Error(metaData?.error?.message || 'Gagal membaca metadata Google Spreadsheet.');
  }

  const existingTitles = new Set<string>(
    (metaData.sheets || []).map((s: any) => s.properties?.title).filter(Boolean)
  );

  const allSheetNames = Object.keys(sheetsPayload);
  const sheetNames =
    onlySheetNames && onlySheetNames.length > 0
      ? allSheetNames.filter((n) => onlySheetNames.includes(n))
      : allSheetNames;

  const missingTitles = sheetNames.filter((name) => !existingTitles.has(name));

  // 2. Create any missing sheets out of the target structured tabs
  if (missingTitles.length > 0) {
    const batchRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: missingTitles.map((title) => ({
            addSheet: { properties: { title } },
          })),
        }),
      }
    );
    if (!batchRes.ok) {
      const errData = await batchRes.json();
      throw new Error(errData?.error?.message || 'Gagal menambahkan sheet baru ke Spreadsheet.');
    }
  }

  // 3. Clear existing ranges for the target tabs
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanId)}/values:batchClear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ranges: sheetNames.map((name) => `'${name}'!A1:ZZ10000`),
      }),
    }
  );

  // 4. Write all target sheets in one atomic values:batchUpdate call
  const valueData = sheetNames.map((name) => ({
    range: `'${name}'!A1`,
    majorDimension: 'ROWS',
    values: sheetsPayload[name],
  }));

  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueData,
      }),
    }
  );

  const updateJson = await updateRes.json();
  if (!updateRes.ok) {
    throw new Error(updateJson?.error?.message || 'Gagal menulis data ke Google Sheets.');
  }

  return {
    updatedSheets: sheetNames.length,
    totalCells: updateJson.totalUpdatedCells || 0,
    spreadsheetTitle: metaData?.properties?.title || cleanId,
    sheetDetails: sheetNames.map((name) => ({
      name,
      rows: Math.max(0, (sheetsPayload[name]?.length || 1) - 1),
    })),
  };
}
