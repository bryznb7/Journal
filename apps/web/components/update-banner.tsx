export function UpdateBanner() {
  return <div className="update-banner" role="alert">
    <p>Nowment has been updated. Reload to continue. Unsaved journal and thought writing is kept on this device.</p>
    <button type="button" onClick={() => location.reload()}>Reload</button>
  </div>;
}
