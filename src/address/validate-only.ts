import { chromium } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';

const SMARTY_DEMO_URL = 'https://www.smarty.com/products/single-address';
const OUTPUT_PATH = path.join(__dirname, '../../data/address-result.json');
const RAW_DATA_PATH = path.join(__dirname, '../../data/address-scraped-raw.json');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface MailboxLocation {
  name: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  price: number;
  priceText: string;
  url: string;
}

interface ValidatedAddress extends MailboxLocation {
  smartyResult: {
    rdi: string;
    cmra: string;
    isResidential: boolean;
    isNotCMRA: boolean;
    passed: boolean;
  };
}

// Step 1: Load and process the raw scraped data
console.log('📦 Loading scraped data...');
const rawData = JSON.parse(fs.readFileSync(RAW_DATA_PATH, 'utf-8'));
console.log(`   Found ${rawData.locations.length} locations`);

// Step 2: Fix the name/price fields - extract price from "name" field
console.log('\n🔧 Processing data to fix name/price fields...');
const processedLocations: MailboxLocation[] = rawData.locations.map((loc: any) => {
  // The "name" field contains the price (e.g., "US$ 9.99 / month")
  const priceMatch = loc.name.match(/US\$\s*([\d.]+)/i);
  const price = priceMatch ? parseFloat(priceMatch[1]) : 0;
  
  return {
    name: loc.city, // Use city as location name
    address: loc.address,
    city: loc.city,
    state: loc.state,
    zip: loc.zip,
    price: price,
    priceText: price > 0 ? `$${price}/month` : 'Unknown',
    url: loc.url,
  };
});

// Step 3: Filter by price < $10
const MAX_PRICE = 10;
const affordableLocations = processedLocations.filter((loc: MailboxLocation) => loc.price > 0 && loc.price < MAX_PRICE);
console.log(`   ${affordableLocations.length} locations under $${MAX_PRICE}/month`);

// Show sample
console.log('\n📋 Sample of filtered addresses:');
affordableLocations.slice(0, 5).forEach((loc: MailboxLocation, i: number) => {
  console.log(`   ${i + 1}. ${loc.city}: ${loc.address}, ${loc.city}, TX ${loc.zip} - $${loc.price}/month`);
});

// Check for --sample flag
const sampleMode = process.argv.includes('--sample');
const sampleSize = parseInt(process.argv[process.argv.indexOf('--sample') + 1]) || 20;

const locationsToValidate = sampleMode ? affordableLocations.slice(0, sampleSize) : affordableLocations;

if (sampleMode) {
  console.log(`\n📌 Sample mode: validating first ${sampleSize} addresses`);
}

// Step 4: Validate with Smarty
console.log(`\n🔍 Validating ${locationsToValidate.length} addresses using Smarty demo page...`);
console.log(`   URL: ${SMARTY_DEMO_URL}\n`);

async function validateWithSmarty(page: any, address: MailboxLocation): Promise<ValidatedAddress> {
  const fullAddress = `${address.address}, ${address.city}, ${address.state} ${address.zip}`;

  try {
    // Wait for the input field to be visible - try multiple selectors
    const inputSelectors = [
      'input[placeholder="Address"]',
      'input[placeholder*="address"]',
      'input[name="street"]',
      'input#street',
      'input[type="text"]',
    ];
    
    let inputFound = false;
    for (const selector of inputSelectors) {
      try {
        await page.waitForSelector(selector, { timeout: 5000 });
        // Clear and fill
        await page.click(selector, { clickCount: 3 });
        await page.fill(selector, fullAddress);
        inputFound = true;
        break;
      } catch {
        continue;
      }
    }

    if (!inputFound) {
      throw new Error('Could not find address input');
    }

    await sleep(500);

    // Click submit button
    const buttonSelectors = [
      'button[type="submit"]',
      'button:has-text("Lookup")',
      'button:has-text("Submit")',
      'button:has-text("Search")',
    ];
    
    let clicked = false;
    for (const selector of buttonSelectors) {
      try {
        const button = await page.$(selector);
        if (button) {
          await button.click();
          clicked = true;
          break;
        }
      } catch {}
    }

    if (!clicked) {
      await page.keyboard.press('Enter');
    }

    // Wait for results - look for the JSON output to appear
    await sleep(4000);

    const pageContent = await page.content();
    const pageText = await page.evaluate(() => document.body.innerText);

    let rdi = 'Unknown';
    let cmra = 'Unknown';

    // Look for RDI in JSON response
    const rdiMatch = pageContent.match(/"rdi"\s*:\s*"([^"]+)"/i) || pageText.match(/"rdi"\s*:\s*"([^"]+)"/i);
    if (rdiMatch) rdi = rdiMatch[1];

    // Look for CMRA in JSON response
    const cmraMatch = pageContent.match(/"dpv_cmra"\s*:\s*"([YN])"/i) || pageText.match(/"dpv_cmra"\s*:\s*"([YN])"/i);
    if (cmraMatch) cmra = cmraMatch[1].toUpperCase();

    return {
      ...address,
      smartyResult: {
        rdi,
        cmra,
        isResidential: rdi.toLowerCase() === 'residential',
        isNotCMRA: cmra === 'N',
        passed: rdi.toLowerCase() === 'residential' && cmra === 'N',
      },
    };
  } catch (error: any) {
    return {
      ...address,
      smartyResult: { rdi: 'Error', cmra: 'Error', isResidential: false, isNotCMRA: false, passed: false },
    };
  }
}

function saveResults(validated: ValidatedAddress[], allFiltered: MailboxLocation[]) {
  const passed = validated.filter((v) => v.smartyResult.passed);
  const result = {
    timestamp: new Date().toISOString(),
    totalScraped: rawData.locations.length,
    filteredByPrice: allFiltered.length,
    passedValidation: passed.length,
    addresses: passed,
    validatedAddresses: validated,
    failedAddresses: validated.filter((v) => !v.smartyResult.passed),
    allFilteredAddresses: allFiltered,
  };
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2));
}

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  try {
    console.log('   Loading Smarty demo page...');
    await page.goto(SMARTY_DEMO_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(5000); // Wait for page to fully load

    const validated: ValidatedAddress[] = [];

    for (let i = 0; i < locationsToValidate.length; i++) {
      const location = locationsToValidate[i];
      process.stdout.write(`  [${i + 1}/${locationsToValidate.length}] ${location.address}, ${location.city}, TX ${location.zip}`);

      const result = await validateWithSmarty(page, location);
      validated.push(result);

      if (result.smartyResult.rdi === 'Error') {
        console.log(` - ⚠️ Error`);
      } else if (result.smartyResult.passed) {
        console.log(` - ✅ PASSED (RDI: ${result.smartyResult.rdi}, CMRA: ${result.smartyResult.cmra})`);
      } else {
        console.log(` - ❌ (RDI: ${result.smartyResult.rdi}, CMRA: ${result.smartyResult.cmra})`);
      }

      await sleep(1500);

      // Save intermediate results every 10 addresses
      if ((i + 1) % 10 === 0) {
        saveResults(validated, affordableLocations);
        console.log(`   💾 Intermediate save at ${i + 1} addresses`);
      }
    }

    // Final save
    saveResults(validated, affordableLocations);
    console.log(`\n💾 Results saved to: ${OUTPUT_PATH}`);
    
    // Summary
    const passed = validated.filter((v) => v.smartyResult.passed);
    console.log('\n' + '═'.repeat(60));
    console.log('📊 SUMMARY');
    console.log('═'.repeat(60));
    console.log(`   Total scraped: ${rawData.locations.length}`);
    console.log(`   Under $10/month: ${affordableLocations.length}`);
    console.log(`   Validated: ${validated.length}`);
    console.log(`   Passed (Residential + CMRA=N): ${passed.length}`);
    console.log('═'.repeat(60));

    if (passed.length > 0) {
      console.log('\n✅ QUALIFYING ADDRESSES:');
      passed.forEach((addr, i) => {
        console.log(`\n${i + 1}. ${addr.name}`);
        console.log(`   Address: ${addr.address}, ${addr.city}, ${addr.state} ${addr.zip}`);
        console.log(`   Price: ${addr.priceText}`);
      });
    } else {
      console.log('\n❌ No addresses passed (Residential + CMRA=N).');
    }

  } finally {
    await browser.close();
  }
}

main().catch(console.error);

