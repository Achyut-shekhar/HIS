// Study definitions (spec R2): one per imaging service, with versioned, insert-only, PROVISIONAL sets (slot length, contrast, preparation,
// report template). Insert only: the guards (HIS19) refuse any change; a set is frozen once written. No screen edits them yet (open item 1).

/**
 * Writes a study definition and its first version (PROVISIONAL) in the caller's transaction (inside withTx). Returns the definition id.
 * `modality`: XRAY, ULTRASOUND, CT or MRI. `template`: { technique, findings, impression } default text (any may be empty).
 */
export async function defineStudy(tx, { serviceId, modality, slotMinutes, usesContrast, preparation = null, template, effectiveFrom, note = "Provisional demo values awaiting the radiologists' approval" }) {
  const [{ id: definitionId }] = await tx.$queryRaw`
    INSERT INTO rad_study_definition (service_id, modality) VALUES (${serviceId}::uuid, ${modality}::rad_modality) RETURNING id::text AS id`;
  await tx.$executeRaw`
    INSERT INTO rad_definition_version (definition_id, version, effective_from, slot_minutes, uses_contrast, preparation, template_technique, template_findings, template_impression, note)
    VALUES (${definitionId}::uuid, 1, ${effectiveFrom}::date, ${slotMinutes}::int, ${usesContrast}, ${preparation}, ${template?.technique ?? ""}, ${template?.findings ?? ""}, ${template?.impression ?? ""}, ${note})`;
  return definitionId;
}
