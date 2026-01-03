const fetch = require("node-fetch");

// -------------------- HELPERS --------------------

function parseBloodPressure(bp) {
  if (!bp || typeof bp !== "string" || !bp.includes("/"))
    return { sys: null, dia: null };

  const [sysStr, diaStr] = bp.split("/");
  const sys = parseInt(sysStr);
  const dia = parseInt(diaStr);

  return {
    sys: isNaN(sys) ? null : sys,
    dia: isNaN(dia) ? null : dia
  };
}

function bloodPressureRisk(bp) {
  const { sys, dia } = parseBloodPressure(bp);

  if (sys === null || dia === null) return 0;
  if (sys < 120 && dia < 80) return 1;
  if (sys >= 120 && sys <= 129 && dia < 80) return 2;
  if ((sys >= 130 && sys <= 139) || (dia >= 80 && dia <= 89)) return 3;
  if (sys >= 140 || dia >= 90) return 4;

  return 0;
}

function temperatureRisk(temp) {
  if (typeof temp !== "number" || isNaN(temp)) return 0;
  if (temp <= 99.5) return 0;
  if (temp >= 99.6 && temp <= 100.9) return 1;
  if (temp >= 101.0) return 2;
  return 0;
}

function ageRisk(age) {
  if (typeof age !== "number" || isNaN(age)) return 0;
  if (age < 40) return 1;
  if (40 <= age && age <= 65) return 1;
  if (age > 65) return 2;
  return 0;
}

function hasDataIssues(p) {
  const { sys, dia } = parseBloodPressure(p.blood_pressure);
  const tempValid = typeof p.temperature === "number";
  const ageValid = typeof p.age === "number";
  return sys === null || dia === null || !tempValid || !ageValid;
}

// -------------------- FETCH WITH RETRY + RATE LIMIT --------------------

async function fetchPage(page, apiKey, retries = 5) {
  const url = `https://assessment.ksensetech.com/api/patients?page=${page}&limit=5`;

  try {
    const res = await fetch(url, {
      headers: { "x-api-key": apiKey }
    });

    if (!res.ok) {
      // Handle rate limit 429
      if (res.status === 429) {
        const body = await res.json();
        const waitSeconds = body.retry_after || 10;

        console.log(`⏳ Rate limited on page ${page}. Waiting ${waitSeconds} seconds...`);
        await new Promise(r => setTimeout(r, waitSeconds * 1000));

        if (retries > 0) {
          console.log(`🔄 Retrying page ${page} (${retries} retries left)...`);
          return fetchPage(page, apiKey, retries - 1);
        }
      }

      // Handle other server errors
      console.log("❌ ERROR STATUS:", res.status);
      console.log("❌ ERROR MESSAGE:", await res.text());
      throw new Error("API error");
    }

    return await res.json();
  } catch (e) {
    if (retries > 0) {
      console.log(`⚠️ Network/API error. Retrying page ${page}... (${retries} attempts left)`);
      await new Promise(r => setTimeout(r, 2000));
      return fetchPage(page, apiKey, retries - 1);
    }
    throw e;
  }
}

// -------------------- FETCH ALL PATIENTS --------------------

async function fetchAllPatients(apiKey) {
  let patients = [];
  let page = 1;
  let totalPages = 10;

  while (page <= totalPages) {
    console.log(`📄 Fetching page ${page} of ${totalPages}...`);

    const response = await fetchPage(page, apiKey);

    if (!response || !response.data || !response.pagination) {
      console.log("❌ Unexpected API Response:");
      console.log(JSON.stringify(response, null, 2));
      throw new Error("Invalid API response");
    }

    patients = patients.concat(response.data);
    totalPages = response.pagination.totalPages;

    page++;
  }

  return patients;
}

// -------------------- PROCESS RISK --------------------

function processPatients(patients) {
  const highRisk = [];
  const fever = [];
  const dataIssues = [];

  for (const p of patients) {
    const bpScore = bloodPressureRisk(p.blood_pressure);
    const tempScore = temperatureRisk(p.temperature);
    const ageScore = ageRisk(p.age);

    const total = bpScore + tempScore + ageScore;

    if (total >= 4) highRisk.push(p.patient_id);
    if (typeof p.temperature === "number" && p.temperature >= 99.6) fever.push(p.patient_id);
    if (hasDataIssues(p)) dataIssues.push(p.patient_id);
  }

  return { highRisk, fever, dataIssues };
}

// -------------------- SUBMIT --------------------

async function submitResults(apiKey, results) {
  console.log("📤 Submitting results...");
  const response = await fetch("https://assessment.ksensetech.com/api/submit-assessment", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey
    },
    body: JSON.stringify({
      high_risk_patients: results.highRisk,
      fever_patients: results.fever,
      data_quality_issues: results.dataIssues
    })
  });

  return response.json();
}

// -------------------- MAIN --------------------

(async () => {
  const API_KEY = "ak_461dc96b53daabb5592fdc2806dccf831e1ac7ae74ee847a";

  console.log("🚀 Starting Healthcare Assessment...");
  const patients = await fetchAllPatients(API_KEY);

  console.log("🧮 Processing risk scores...");
  const results = processPatients(patients);

  console.log("📤 Submitting results...");
  const submission = await submitResults(API_KEY, results);

  console.log("🎉 DONE — Assessment Response:");
  console.log(JSON.stringify(submission, null, 2));
})();
