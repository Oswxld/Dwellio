import { supabase } from '../../../lib/supabase'
import { fetchPropertyStructure } from '../../properties/data/propertyStructureRepository'

export type ManagedBillingMethod = 'fixed' | 'usage'
export type ManagedBillingApplicability = 'mandatory' | 'optional' | 'off'

export type ManagedBillingUnit = {
  id: string
  name: string
  buildingName: string
  floorName: string
}

export type ManagedBillingMeter = {
  id: string
  unitId: string
  serial: string
  latestReading: number | null
}

export type ManagedBillingService = {
  id: string
  name: string
  billingMethod: ManagedBillingMethod
  applicability: ManagedBillingApplicability
  isActive: boolean
  currentRate: number | null
  rateEffectiveFrom: string | null
  meters: ManagedBillingMeter[]
  meterCount: number
  unitCount: number
  meteredUnitIds: string[]
}

export type BillingServicesManagerData = {
  services: ManagedBillingService[]
  units: ManagedBillingUnit[]
}

export type OpeningReadingInput = {
  unitId: string
  value: number
}

export type CreateBillingServiceInput = {
  propertyId: string
  name: string
  billingMethod: ManagedBillingMethod
  applicability: Exclude<ManagedBillingApplicability, 'off'>
  isActive: boolean
  rate: number
  effectiveFrom: string
  openingReadings?: OpeningReadingInput[]
}

export type UpdateBillingServiceInput = {
  serviceId: string
  propertyId: string
  name: string
  billingMethod: ManagedBillingMethod
  applicability: ManagedBillingApplicability
  isActive: boolean
  rate: number
  effectiveFrom: string
  openingReadings?: OpeningReadingInput[]
}

type ErrorLike = {
  message?: unknown
  code?: unknown
  details?: unknown
  hint?: unknown
}

function createMeterSerialNumber(
  serviceId: string,
  unitId: string,
) {
  const randomSuffix = globalThis.crypto
    .randomUUID()
    .replaceAll('-', '')
    .slice(0, 10)
    .toUpperCase()

  return [
    'DW',
    serviceId.slice(0, 8).toUpperCase(),
    unitId.slice(0, 8).toUpperCase(),
    randomSuffix,
  ].join('-')
}

function logServiceError(
  operation: string,
  error: unknown,
  context: Record<string, unknown> = {},
) {
  const payload =
    typeof error === 'object' && error !== null
      ? error as ErrorLike
      : {}

  console.error(`[BillingServices] ${operation} failed`, {
    context,
    message:
      typeof payload.message === 'string'
        ? payload.message
        : error instanceof Error
          ? error.message
          : String(error),
    code: payload.code,
    details: payload.details,
    hint: payload.hint,
    error,
  })
}

function rateApplies(
  effectiveFrom: string,
  effectiveTo: string | null,
  date: string,
) {
  return (
    effectiveFrom <= date &&
    (effectiveTo === null || effectiveTo >= date)
  )
}

async function getCurrentUserId() {
  const { data, error } = await supabase.auth.getUser()

  if (error) {
    logServiceError('get current user', error)
    throw error
  }

  if (!data.user) {
    throw new Error('You are not signed in.')
  }

  return data.user.id
}

export async function fetchBillingServicesManagerData(
  propertyId: string,
  effectiveDate: string,
): Promise<BillingServicesManagerData> {
  const [services, structure] = await Promise.all([
    readPages<{id:string;name:string;billing_method:ManagedBillingMethod;applicability:ManagedBillingApplicability;is_active:boolean}>((from,to) =>
      supabase.from('billing_services').select('id, name, billing_method, applicability, is_active')
        .eq('property_id',propertyId).order('name').order('id').range(from,to)),
    fetchPropertyStructure(propertyId),
  ])
  const floors = new Map(structure.floors.map(f => [f.id,f]))
  const buildings = new Map(structure.buildings.map(b => [b.id,b]))
  const units: ManagedBillingUnit[] = structure.units.map(unit => {
    const floor = floors.get(unit.floor_id)
    return {id:unit.id,name:unit.name,buildingName:buildings.get(floor?.building_id??'')?.name??'',floorName:floor?.name??''}
  })
  const unitIds = new Set(units.map(unit=>unit.id))
  type Rate = {service_id:string;rate:number|string;effective_from:string;effective_to:string|null}
  type Meter = {id:string;unit_id:string;service_id:string;serial_number:string;status:string;
    meter_readings:{value:number|string;reading_date:string;recorded_at:string;id:string}[]}
  const rates:Rate[]=[]
  const meters:Meter[]=[]
  // Bound the IN filters and page results. Embedded readings return at most the
  // latest active reading for each meter, never an entire historical ledger.
  for(let i=0;i<services.length;i+=80){
    const ids=services.slice(i,i+80).map(s=>s.id)
    const [nextRates,nextMeters]=await Promise.all([
      readPages<Rate>((from,to)=>supabase.from('billing_service_rates')
        .select('service_id, rate, effective_from, effective_to').in('service_id',ids)
        .order('service_id').order('effective_from').range(from,to)),
      readPages<Meter>((from,to)=>supabase.from('meters')
        .select('id, unit_id, service_id, serial_number, status, meter_readings(id, value, reading_date, recorded_at)')
        .in('service_id',ids).eq('status','active').eq('meter_readings.status','active')
        .order('id').order('reading_date',{referencedTable:'meter_readings',ascending:false})
        .order('recorded_at',{referencedTable:'meter_readings',ascending:false})
        .order('id',{referencedTable:'meter_readings',ascending:false})
        .limit(1,{referencedTable:'meter_readings'}).range(from,to))
    ])
    rates.push(...nextRates)
    meters.push(...nextMeters.filter(m=>unitIds.has(m.unit_id)))
  }

  return {units,services:services.map(service=>{
    const applicable=rates.filter(rate=>rate.service_id===service.id&&rateApplies(rate.effective_from,rate.effective_to,effectiveDate))
      .sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0]
    const activeMeters=meters.filter(m=>m.service_id===service.id)
    const configured=[...new Set(activeMeters.map(m=>m.unit_id))]
    const finite=(value:unknown)=>value===null||value===undefined||value===''?null:Number.isFinite(Number(value))?Number(value):null
    return {
      id:service.id,name:service.name,billingMethod:service.billing_method,applicability:service.applicability,isActive:service.is_active===true,
      currentRate:finite(applicable?.rate),rateEffectiveFrom:applicable?.effective_from??null,
      meterCount:configured.length,unitCount:units.length,meteredUnitIds:configured,
      meters:activeMeters.map(m=>({id:m.id,unitId:m.unit_id,serial:m.serial_number,latestReading:finite(m.meter_readings?.[0]?.value)}))
    }
  })}
}

// Stable page order is supplied by each query; a short page completes the list.
async function readPages<T>(query:(from:number,to:number)=>PromiseLike<{data:unknown;error:unknown}>):Promise<T[]>{
  const rows:T[]=[]
  for(let from=0;;from+=200){
    const {data,error}=await query(from,from+199)
    if(error)throw error
    const page=(data??[]) as T[]
    rows.push(...page)
    if(page.length<200)return rows
  }
}

async function saveRate(
  serviceId: string,
  rate: number,
  effectiveFrom: string,
) {
  const { data: existing, error: lookupError } = await supabase
    .from('billing_service_rates')
    .select('service_id, effective_from')
    .eq('service_id', serviceId)
    .eq('effective_from', effectiveFrom)
    .maybeSingle()

  if (lookupError) {
    logServiceError('check billing service rate', lookupError, {
      serviceId,
      effectiveFrom,
    })
    throw lookupError
  }

  if (existing) {
    const { error } = await supabase
      .from('billing_service_rates')
      .update({ rate })
      .eq('service_id', serviceId)
      .eq('effective_from', effectiveFrom)

    if (error) {
      logServiceError('update billing service rate', error, {
        serviceId,
        effectiveFrom,
        rate,
      })
      throw error
    }

    return
  }

  const { error } = await supabase
    .from('billing_service_rates')
    .insert({
      service_id: serviceId,
      rate,
      effective_from: effectiveFrom,
      effective_to: null,
    })

  if (error) {
    logServiceError('insert billing service rate', error, {
      serviceId,
      effectiveFrom,
      rate,
    })
    throw error
  }
}

async function ensureUsageMetersAndOpeningReadings(
  serviceId: string,
  effectiveFrom: string,
  openingReadings: OpeningReadingInput[],
) {
  const none={metersCreated:0,nonZeroOpenings:0}
  if (openingReadings.length === 0) return none

  const userId = await getCurrentUserId()
  const unitIds = openingReadings.map(item => item.unitId)

  const { data: existingMeters, error: existingError } = await supabase
    .from('meters')
    .select('id, unit_id')
    .eq('service_id', serviceId)
    .eq('status', 'active')
    .in('unit_id', unitIds)

  if (existingError) {
    logServiceError('check existing usage meters', existingError, {
      serviceId,
      unitIds,
    })
    throw existingError
  }

  const existingUnitIds = new Set(
    (existingMeters ?? []).map(meter => meter.unit_id),
  )

  const missingRows = openingReadings.filter(
    item => !existingUnitIds.has(item.unitId),
  )

  if (missingRows.length === 0) return none

  const { data: createdMeters, error: meterError } = await supabase
    .from('meters')
    .insert(
      missingRows.map(item => ({
        unit_id: item.unitId,
        service_id: serviceId,
        serial_number: createMeterSerialNumber(
          serviceId,
          item.unitId,
        ),
        status: 'active',
        installed_at: effectiveFrom,
      })),
    )
    .select('id, unit_id')

  if (meterError) {
    logServiceError('create usage meters', meterError, {
      serviceId,
      effectiveFrom,
      unitIds: missingRows.map(item => item.unitId),
    })
    throw meterError
  }

  const readingMap = new Map(
    missingRows.map(item => [item.unitId, item.value]),
  )
  if(!createdMeters || createdMeters.length!==missingRows.length ||
    new Set(createdMeters.map(m=>m.unit_id)).size!==missingRows.length ||
    createdMeters.some(m=>!readingMap.has(m.unit_id))){
    throw new Error('Could not confirm the new meter records. Reload before attempting another save.')
  }

  const recordedAt = new Date().toISOString()

  const { error: readingError } = await supabase
    .from('meter_readings')
    .insert(
      (createdMeters ?? []).map(meter => ({
        meter_id: meter.id,
        reading_date: effectiveFrom,
        value: readingMap.get(meter.unit_id) ?? 0,
        status: 'active',
        recorded_by: userId,
        recorded_at: recordedAt,
      })),
    )

  if (readingError) {
    logServiceError('create opening meter readings', readingError, {
      serviceId,
      effectiveFrom,
      meterIds: (createdMeters ?? []).map(meter => meter.id),
    })
    throw readingError
  }
  return {metersCreated:createdMeters.length, nonZeroOpenings:createdMeters.filter(m=>readingMap.get(m.unit_id)!==0).length}
}

export async function createBillingServiceConfiguration(
  input: CreateBillingServiceInput,
) {
  const servicePayload = {
    property_id: input.propertyId,
    name: input.name.trim(),
    billing_method: input.billingMethod,
    applicability: input.applicability,
    is_active: input.isActive,
  }

  const { data: service, error: serviceError } = await supabase
    .from('billing_services')
    .insert(servicePayload)
    .select('id')
    .single()

  if (serviceError) {
    logServiceError('create billing service', serviceError, {
      ...servicePayload,
      rate: input.rate,
      effectiveFrom: input.effectiveFrom,
    })
    throw serviceError
  }

  let meterResult={metersCreated:0,nonZeroOpenings:0}
  try {
    await saveRate(service.id, input.rate, input.effectiveFrom)

    if (input.billingMethod === 'usage') {
      meterResult=await ensureUsageMetersAndOpeningReadings(
        service.id,
        input.effectiveFrom,
        input.openingReadings ?? [],
      )
    }
  } catch (error) {
    logServiceError('finish billing service setup', error, {
      serviceId: service.id,
      billingMethod: input.billingMethod,
    })
    throw error
  }

  console.info('[BillingServices] Billing service created', {
    serviceId: service.id,
    propertyId: input.propertyId,
    billingMethod: input.billingMethod,
  })

  return {serviceId:service.id,...meterResult}
}

export async function updateBillingServiceConfiguration(
  input: UpdateBillingServiceInput,
) {
  const payload = {
    name: input.name.trim(),
    billing_method: input.billingMethod,
    applicability: input.applicability,
    is_active: input.isActive,
  }

  const { error } = await supabase
    .from('billing_services')
    .update(payload)
    .eq('id', input.serviceId)
    .eq('property_id', input.propertyId)

  if (error) {
    logServiceError('update billing service', error, {
      serviceId: input.serviceId,
      propertyId: input.propertyId,
      ...payload,
    })
    throw error
  }

  await saveRate(
    input.serviceId,
    input.rate,
    input.effectiveFrom,
  )

  let meterResult={metersCreated:0,nonZeroOpenings:0}
  if (input.billingMethod === 'usage') {
    meterResult=await ensureUsageMetersAndOpeningReadings(
      input.serviceId,
      input.effectiveFrom,
      input.openingReadings ?? [],
    )
  }

  console.info('[BillingServices] Billing service updated', {
    serviceId: input.serviceId,
    propertyId: input.propertyId,
    billingMethod: input.billingMethod,
  })
  return {serviceId:input.serviceId,...meterResult}
}

