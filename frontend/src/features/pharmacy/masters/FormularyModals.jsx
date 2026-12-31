// The formulary's and vendors' propose forms, each in a dialog. A form builds ONE change and hands it to
// ProposePanel, which checks it and sends it for approval (a second person decides; nothing is written
// before). Fixed once created (shown, never editable): a generic's name; a medicine's code, generic, form,
// strength and dose unit; a vendor's name and GSTIN.
import { useState } from "react";
import { Checkbox, Modal, NativeSelect, SegmentedControl, Stack, Text, Textarea, TextInput } from "@mantine/core";
import { ProposePanel } from "../../../shared/masters/ProposePanel.jsx";
import { GenericPicker } from "./GenericPicker.jsx";
import {
  FORM_OPTIONS,
  genericCreate,
  genericUpdate,
  itemCreate,
  isStockOnly,
  itemTitle,
  itemUpdate,
  KIND_OPTIONS,
  KIND_WORDS,
  ROUTE_OPTIONS,
  SCHEDULE_OPTIONS,
  termsText,
  UNIT_OPTIONS,
  vendorCreate,
  vendorUpdate,
} from "./formulary-form.js";
import { useCheckFormularyChange, useProposeFormularyChange } from "./masters.queries.js";

/** The shared frame: the dialog, and the panel that checks and sends `change`. */
function Frame({ title, opened, onClose, change, defaultNote, onFieldErrors, children }) {
  const check = useCheckFormularyChange();
  const propose = useProposeFormularyChange();
  return (
    <Modal opened={opened} onClose={onClose} title={title} size="lg" closeOnClickOutside={false} closeButtonProps={{ "aria-label": "Close" }}>
      <Stack gap="sm">
        {children}
        <ProposePanel change={change} check={check} propose={propose} defaultNote={defaultNote} onFieldErrors={onFieldErrors} />
      </Stack>
    </Modal>
  );
}

const TERMS_HELP = "Words an allergy to this medicine is matched on, separated by commas (at least 4 letters each, for example penicillin, amoxicillin)";

function TermsField({ value, onChange, error }) {
  return (
    <Textarea
      label="Allergy terms"
      description={TERMS_HELP}
      value={value}
      error={error}
      autosize
      minRows={2}
      onChange={(e) => {
        const { value: v } = e.currentTarget;
        onChange(v);
      }}
    />
  );
}

const HIGH_ALERT_HELP = "A high-alert medicine (for example insulin, heparin, potassium chloride, morphine) is verified twice: a second pharmacist must check every inpatient order before it can be dispensed";

function HighAlertField({ checked, onChange, error }) {
  return <Checkbox label="High alert" description={HIGH_ALERT_HELP} checked={checked} error={error} onChange={(e) => onChange(e.currentTarget.checked)} />;
}

const ESSENTIAL_HELP = "On the hospital's essential medicines list: shown with an Essential badge in the formulary, the stock pages and the reorder list";

function EssentialField({ checked, onChange, error }) {
  return <Checkbox label="Essential" description={ESSENTIAL_HELP} checked={checked} error={error} onChange={(e) => onChange(e.currentTarget.checked)} />;
}

function Fixed({ label, children }) {
  return (
    <Text size="sm">
      <Text span fw={600}>
        {label}:
      </Text>{" "}
      {children}
    </Text>
  );
}

const field = (errors, name) => errors[name];

export function ProposeGenericModal({ opened, onClose }) {
  return opened ? <GenericCreate opened onClose={onClose} /> : null;
}
function GenericCreate({ opened, onClose }) {
  const [f, setF] = useState({ name: "", terms: "", highAlert: false, essential: false });
  const [errors, setErrors] = useState({});
  return (
    <Frame title="Propose a new generic" opened={opened} onClose={onClose} change={genericCreate(f)} onFieldErrors={setErrors}>
      <TextInput label="Generic name" value={f.name} error={field(errors, "name")} autoComplete="off" onChange={(e) => { const { value } = e.currentTarget; setF((p) => ({ ...p, name: value })); }} />
      <TermsField value={f.terms} error={field(errors, "allergyTerms")} onChange={(terms) => setF((p) => ({ ...p, terms }))} />
      <HighAlertField checked={f.highAlert} error={field(errors, "highAlert")} onChange={(highAlert) => setF((p) => ({ ...p, highAlert }))} />
      <EssentialField checked={f.essential} error={field(errors, "essential")} onChange={(essential) => setF((p) => ({ ...p, essential }))} />
    </Frame>
  );
}

export function ChangeGenericModal({ generic, onClose }) {
  return generic ? <GenericEdit generic={generic} onClose={onClose} /> : null;
}
function GenericEdit({ generic, onClose }) {
  const [f, setF] = useState({ terms: termsText(generic.allergyTerms), active: generic.active, highAlert: generic.highAlert === true, essential: generic.essential === true });
  const [errors, setErrors] = useState({});
  return (
    <Frame title={`Propose a change: ${generic.name}`} opened onClose={onClose} change={genericUpdate(generic, f)} onFieldErrors={setErrors}>
      <Fixed label="Name (never changes)">{generic.name}</Fixed>
      <TermsField value={f.terms} error={field(errors, "allergyTerms")} onChange={(terms) => setF((p) => ({ ...p, terms }))} />
      <HighAlertField checked={f.highAlert} error={field(errors, "highAlert")} onChange={(highAlert) => setF((p) => ({ ...p, highAlert }))} />
      <EssentialField checked={f.essential} error={field(errors, "essential")} onChange={(essential) => setF((p) => ({ ...p, essential }))} />
      <Checkbox
        label="Active"
        description={generic.activeItemCount > 0 ? "A generic with active medicines cannot be deactivated: deactivate its medicines first" : undefined}
        checked={f.active}
        error={field(errors, "active")}
        onChange={(e) => { const { checked } = e.currentTarget; setF((p) => ({ ...p, active: checked })); }}
      />
    </Frame>
  );
}

const ITEM_START = { kind: "DRUG", unitWord: "", mode: "existing", generic: null, newName: "", terms: "", highAlert: false, code: "", form: "TABLET", strength: "", doseUnit: "MG", brandName: "", defaultRoute: "ORAL", schedule: "NONE", inFormulary: true };

export function ProposeMedicineModal({ opened, onClose }) {
  return opened ? <MedicineCreate opened onClose={onClose} /> : null;
}
function MedicineCreate({ opened, onClose }) {
  const [f, setF] = useState(ITEM_START);
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setF((p) => ({ ...p, [name]: value }));
  };
  const select = (name) => (value) => setF((p) => ({ ...p, [name]: value }));
  return (
    <Frame title={f.kind === "DRUG" ? "Propose a new medicine" : `Propose a new ${KIND_WORDS[f.kind].toLowerCase()}`} opened={opened} onClose={onClose} change={itemCreate(f)} onFieldErrors={setErrors}>
      <NativeSelect label="Item kind" description="A drug is prescribed and dispensed; a consumable or an implant is used in the operation theatre and comes from the OT store" data={KIND_OPTIONS} value={f.kind} error={field(errors, "kind")} onChange={set("kind")} />
      {f.kind !== "DRUG" ? (
        <StockOnlyFields f={f} errors={errors} set={set} />
      ) : (
        <>
      <SegmentedControl
        aria-label="Generic"
        value={f.mode}
        onChange={select("mode")}
        data={[
          { value: "existing", label: "Existing generic" },
          { value: "new", label: "New generic" },
        ]}
      />
      {f.mode === "existing" ? (
        <GenericPicker value={f.generic} onChange={select("generic")} error={field(errors, "genericId")} />
      ) : (
        <>
          <TextInput label="New generic name" value={f.newName} error={field(errors, "newGeneric.name")} autoComplete="off" onChange={set("newName")} />
          <TermsField value={f.terms} error={field(errors, "newGeneric.allergyTerms")} onChange={select("terms")} />
          <HighAlertField checked={f.highAlert} error={field(errors, "newGeneric.highAlert")} onChange={select("highAlert")} />
        </>
      )}
      <TextInput label="Item code" description="2 to 20 letters, digits or -; never reused" value={f.code} error={field(errors, "code")} autoComplete="off" onChange={set("code")} />
      <NativeSelect label="Form" data={FORM_OPTIONS} value={f.form} error={field(errors, "form")} onChange={set("form")} />
      <TextInput label="Strength" description="For example 500 mg" value={f.strength} error={field(errors, "strength")} autoComplete="off" onChange={set("strength")} />
      <NativeSelect label="Dose unit" data={UNIT_OPTIONS} value={f.doseUnit} error={field(errors, "doseUnit")} onChange={set("doseUnit")} />
      <ItemFields f={f} errors={errors} set={set} setF={setF} />
        </>
      )}
    </Frame>
  );
}

/** The fields of a new consumable or implant: its code, its name, the unit word. No generic, no dose fields. */
function StockOnlyFields({ f, errors, set }) {
  return (
    <>
      <TextInput label="Item code" description="2 to 20 letters, digits or -; never reused" value={f.code} error={field(errors, "code")} autoComplete="off" onChange={set("code")} />
      <TextInput label="Item name" description="For example Locking compression plate 8-hole" value={f.brandName} error={field(errors, "brandName")} autoComplete="off" onChange={set("brandName")} />
      <TextInput label="Unit word" description="What one unit is called, for example piece or pack" value={f.unitWord} error={field(errors, "unitWord")} autoComplete="off" onChange={set("unitWord")} />
      {f.kind === "IMPLANT" && <Checkbox label="Serial number tracked" description="Every implant has its own serial number, recorded when it is used" checked readOnly onChange={() => {}} />}
    </>
  );
}

/** The fields of a medicine that can change after it is created. */
function ItemFields({ f, errors, set, setF }) {
  return (
    <>
      <TextInput label="Brand name" description="Optional" value={f.brandName} error={field(errors, "brandName")} autoComplete="off" onChange={set("brandName")} />
      <NativeSelect label="Default route" data={ROUTE_OPTIONS} value={f.defaultRoute} error={field(errors, "defaultRoute")} onChange={set("defaultRoute")} />
      <NativeSelect
        label="Schedule"
        description="A change applies to dispenses from then on; the registers keep what was written"
        data={SCHEDULE_OPTIONS}
        value={f.schedule}
        error={field(errors, "schedule")}
        onChange={set("schedule")}
      />
      <Checkbox label="In formulary" checked={f.inFormulary} error={field(errors, "inFormulary")} onChange={(e) => { const { checked } = e.currentTarget; setF((p) => ({ ...p, inFormulary: checked })); }} />
      {"active" in f && (
        <Checkbox
          label="Active"
          description="An inactive medicine cannot be prescribed or received"
          checked={f.active}
          error={field(errors, "active")}
          onChange={(e) => { const { checked } = e.currentTarget; setF((p) => ({ ...p, active: checked })); }}
        />
      )}
    </>
  );
}

export function ChangeMedicineModal({ item, onClose }) {
  return item ? <MedicineEdit item={item} onClose={onClose} /> : null;
}
function MedicineEdit({ item, onClose }) {
  const stockOnly = isStockOnly(item);
  const [f, setF] = useState({ brandName: item.brandName ?? "", defaultRoute: item.defaultRoute, schedule: item.schedule, inFormulary: item.inFormulary, active: item.active });
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setF((p) => ({ ...p, [name]: value }));
  };
  return (
    <Frame title={`Propose a change: ${itemTitle(item)}`} opened onClose={onClose} change={itemUpdate(item, f)} onFieldErrors={setErrors}>
      {stockOnly ? (
        <>
          <Fixed label="Kind, code, unit word and serial tracking (never change)">
            {KIND_WORDS[item.kind]}, {item.code}
            {item.unitWord ? `, ${item.unitWord}` : ""}
            {item.serialTracked ? ", serial tracked" : ""}
          </Fixed>
          <TextInput label="Item name" value={f.brandName} error={field(errors, "brandName")} autoComplete="off" onChange={set("brandName")} />
          <Checkbox label="Active" description="An inactive item cannot be received or used" checked={f.active} error={field(errors, "active")} onChange={(e) => { const { checked } = e.currentTarget; setF((p) => ({ ...p, active: checked })); }} />
        </>
      ) : (
        <>
          <Fixed label="Code, generic, form, strength and dose unit (never change)">
            {item.code}, {item.genericName}, {item.strength}
          </Fixed>
          <ItemFields f={f} errors={errors} set={set} setF={setF} />
        </>
      )}
    </Frame>
  );
}

export function ProposeVendorModal({ opened, onClose }) {
  return opened ? <VendorCreate opened onClose={onClose} /> : null;
}
function VendorCreate({ opened, onClose }) {
  const [f, setF] = useState({ name: "", gstin: "" });
  const [errors, setErrors] = useState({});
  const set = (name) => (e) => {
    const { value } = e.currentTarget;
    setF((p) => ({ ...p, [name]: value }));
  };
  return (
    <Frame title="Propose a vendor" opened={opened} onClose={onClose} change={vendorCreate(f)} onFieldErrors={setErrors}>
      <TextInput label="Vendor name" value={f.name} error={field(errors, "name")} autoComplete="off" onChange={set("name")} />
      <TextInput label="GSTIN" description="Optional, 15 characters, like 05ABCDE1234F1Z5" value={f.gstin} error={field(errors, "gstin")} autoComplete="off" onChange={set("gstin")} />
    </Frame>
  );
}

export function ChangeVendorModal({ vendor, onClose }) {
  return vendor ? <VendorEdit vendor={vendor} onClose={onClose} /> : null;
}
function VendorEdit({ vendor, onClose }) {
  const [active, setActive] = useState(vendor.active);
  const [errors, setErrors] = useState({});
  return (
    <Frame title={`Propose a change: ${vendor.name}`} opened onClose={onClose} change={vendorUpdate(vendor, active)} onFieldErrors={setErrors}>
      <Fixed label="Name and GSTIN (never change)">
        {vendor.name}
        {vendor.gstin ? `, ${vendor.gstin}` : ""}
      </Fixed>
      <Checkbox
        label="Active"
        description="An inactive vendor cannot be chosen at goods receipt"
        checked={active}
        error={field(errors, "active")}
        onChange={(e) => { const { checked } = e.currentTarget; setActive(checked); }}
      />
    </Frame>
  );
}
