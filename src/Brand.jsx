import { clinicLogos, SOFTWARE_NAME } from './lib/brand'

// The clinic's logo or name. Before sign-in no clinic is known, so it is the name of the software.
export default function Brand({ clinic = SOFTWARE_NAME }) {
  return clinicLogos[clinic] ? <img src={clinicLogos[clinic]} alt={clinic}/> : <strong className="brand-name">{clinic}</strong>
}
