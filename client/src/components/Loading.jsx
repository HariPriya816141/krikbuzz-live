export default function Loading({ label = 'Loading match data' }) {
  return <div className="loading-state" role="status"><span className="spinner" />{label}</div>;
}
