export type SourceReview = { terms: Array<{ key: string; sheet: string; cells: Array<{ cell: string; value: string }>; extracted?: { unit: string; amount: number; minimum?: number; amountCell: string; minimumCell?: string } }>; missing: string[]; warnings: string[] };
export function SourceChargeEvidence({ review }: { review: SourceReview }) {
  return <div className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
    <p>Workbook evidence only. Confirm which carrier terms are approved for customer billing. Blank values never mean zero.</p>
    {review.missing.length > 0 && <p className="text-amber-800 dark:text-amber-300">Not resolved by the workbook review: {review.missing.join(", ")}.</p>}
    {review.warnings.map(warning => <p key={warning} className="text-amber-800 dark:text-amber-300">{warning}</p>)}
    <details><summary className="cursor-pointer">Review {review.terms.length} source terms with worksheet and cell</summary><div role="region" aria-label="Source term evidence rows" tabIndex={0} className="max-h-72 overflow-auto">
      <table className="w-full min-w-[28rem] text-left"><thead><tr><th>Rule</th><th>Read from file</th><th>Source cells</th></tr></thead><tbody>
        {review.terms.map((term, i) => <tr key={i} className="border-t"><th scope="row" className="py-1 pr-3 align-top">{term.key}</th><td className="pr-3">{term.extracted ? <>{term.extracted.amount} {term.extracted.unit}{term.extracted.minimum !== undefined ? "; minimum " + term.extracted.minimum : ""}</> : "Check raw row"}</td><td>{term.cells.map(cell => <span className="mr-3 inline-block" key={cell.cell}><b>{term.sheet}!{cell.cell}</b>: {cell.value}</span>)}</td></tr>)}
      </tbody></table>
    </div></details>
  </div>;
}
