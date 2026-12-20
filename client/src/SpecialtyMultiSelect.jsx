export default function SpecialtyMultiSelect({
  specialties = [],
  value = [],
  onChange,
  disabled = false,
  idPrefix = 'specialty',
  label = 'Preferred Specialty / Department',
  required = true,
  hint = 'Select one or more departments — choose all that apply.',
  error,
}) {
  const selected = Array.isArray(value) ? value : [];

  function toggle(id) {
    const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
    onChange?.(next);
  }

  return (
    <fieldset
      className={`specialty-field ${error ? 'invalid' : ''}`}
      aria-describedby={`${idPrefix}-specialty-status`}
      disabled={disabled}
    >
      <legend>
        {label}
        {required && <span className="req"> *</span>}
      </legend>
      {hint && <span className="hint specialty-hint">{hint}</span>}
      <div className="specialty-options">
        {specialties.map((sp) => {
          const checked = selected.includes(sp.id);
          const inputId = `${idPrefix}-specialty-${sp.id}`;
          return (
            <label
              key={sp.id}
              htmlFor={inputId}
              className={`specialty-option ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}`}
            >
              <input
                id={inputId}
                name={`${idPrefix}-specialties`}
                type="checkbox"
                value={sp.id}
                checked={checked}
                onChange={() => toggle(sp.id)}
                disabled={disabled}
              />
              <span className="specialty-option-body">
                <span className="specialty-option-title">{sp.formLabel}</span>
                <span className="specialty-option-meta">{sp.doctor}</span>
                <span className="specialty-option-dept">{sp.department}</span>
              </span>
            </label>
          );
        })}
      </div>
      <span
        id={`${idPrefix}-specialty-status`}
        className="specialty-selection-note"
        aria-live="polite"
      >
        {selected.length
          ? `${selected.length} department${selected.length === 1 ? '' : 's'} selected`
          : 'No department selected yet.'}
      </span>
      {error && (
        <span className="error-text" role="alert">
          {error}
        </span>
      )}
    </fieldset>
  );
}
