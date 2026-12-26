export default function ConnectionStatus({ status }) {
  const label = status === 'connected' ? 'Live connection' : status === 'reconnecting' ? 'Reconnecting' : 'Connecting';
  return <span className={`connection connection-${status}`} aria-live="polite"><i />{label}</span>;
}
