import { type CsvColumn, downloadCsv, toCsv } from '../lib/csv';
import { useT } from '../lib/i18n';

/** PostgREST answers at most this many rows whatever `.limit()` asks for. */
const POSTGREST_ROW_CAP = 1000;

/** Download the rows the screen already loaded as a CSV.
 *
 * Client-side on purpose: it can only write what this reader's query already
 * returned, so RLS and the view gates apply unchanged and there is nothing new
 * to authorise. It exports exactly the rows it is handed, and which those are
 * is the page's call: a search box is a way of looking, not a choice of what to
 * take, so a page with one hands over every loaded row; a member filter (rank,
 * tower level — MemberFilterBar) IS a choice of whom to take, so those pages
 * hand over the filtered rows and name the file after the filter.
 */
export function ExportButton<Row>({
  rows,
  columns,
  filename,
}: {
  rows: readonly Row[] | undefined;
  columns: readonly CsvColumn<Row>[];
  /** Without the extension or date; both are added here. */
  filename: string;
}) {
  const t = useT();
  const capped = rows !== undefined && rows.length >= POSTGREST_ROW_CAP;
  return (
    <button
      type="button"
      disabled={rows === undefined || rows.length === 0}
      title={
        capped
          ? t('Only the first {count} rows are loaded; this file stops there.', {
              count: POSTGREST_ROW_CAP,
            })
          : undefined
      }
      onClick={() => {
        if (rows === undefined) {
          return;
        }
        const day = new Date().toISOString().slice(0, 10);
        downloadCsv(`${filename}-${day}.csv`, toCsv(rows, columns));
      }}
    >
      {capped ? t('Export CSV (first 1000)') : t('Export CSV')}
    </button>
  );
}
