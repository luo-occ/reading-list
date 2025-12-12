import { chromium } from 'playwright';
import * as fs from 'fs';
import * as path from 'path';

const SMARTY_DEMO_URL = 'https://www.smarty.com/products/single-address';
const OUTPUT_PATH = path.join(__dirname, '../../data/address-result.json');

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

// Load current results
console.log('📦 Loading current results...');
const currentResults = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf-8'));

// Find addresses with errors
const errorAddresses = currentResults.validatedAddresses?.filter(
  (addr: ValidatedAddress) => addr.smartyResult.rdi === 'Error'
) || [];

const successAddresses = currentResults.validatedAddresses?.filter(
  (addr: ValidatedAddress) => addr.smartyResult.rdi !== 'Error'
) || [];

console.log(`   Total validated: ${currentResults.validatedAddresses?.length || 0}`);
console.log(`   Successful: ${successAddresses.length}`);
console.log(`   Errors to retry: ${errorAddresses.length}`);

if (errorAddresses.length === 0) {
  console.log('\n✅ No errors to retry!');
  process.exit(0);
}

// Check for --sample flag
const sampleMode = process.argv.includes('--sample');
const sampleSize = parseInt(process.argv[process.argv.indexOf('--sample') + 1]) || 20;

const locationsToRetry = sampleMode ? errorAddresses.slice(0, sampleSize) : errorAddresses;

if (sampleMode) {
  console.log(`\n📌 Sample mode: retrying first ${sampleSize} error addresses`);
}

console.log(`\n🔄 Retrying ${locationsToRetry.length} addresses...`);

async function validateWithSmarty(page: any, address: MailboxLocation): Promise<ValidatedAddress> {
  const fullAddress = `${address.address}, ${address.city}, ${address.state} ${address.zip}`;

  try {
    // Wait for the input field to be visible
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
    ];
    
    for (const selector of buttonSelectors) {
      try {
        const button = await page.$(selector);
        if (button) {
          await button.click();
          break;
        }
      } catch {}
    }

    // Wait for results
    await sleep(4000);

    const pageContent = await page.content();
    const pageText = await page.evaluate(() => document.body.innerText);

    let rdi = 'Unknown';
    let cmra = 'Unknown';

    const rdiMatch = pageContent.match(/"rdi"\s*:\s*"([^"]+)"/i) || pageText.match(/"rdi"\s*:\s*"([^"]+)"/i);
    if (rdiMatch) rdi = rdiMatch[1];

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

function saveResults(newlyValidated: ValidatedAddress[], remainingErrors: ValidatedAddress[]) {
  // Merge: keep successful ones + newly validated + remaining errors
  const allValidated = [
    ...successAddresses,
    ...newlyValidated,
    ...remainingErrors,
  ];
  
  const passed = allValidated.filter((v: ValidatedAddress) => v.smartyResult.passed);
  const failed = allValidated.filter((v: ValidatedAddress) => !v.smartyResult.passed && v.smartyResult.rdi !== 'Error');
  
  const result = {
    timestamp: new Date().toISOString(),
    totalScraped: currentResults.totalScraped,
    filteredByPrice: currentResults.filteredByPrice,
    passedValidation: passed.length,
    addresses: passed,
    validatedAddresses: allValidated,
    failedAddresses: failed,
    allFilteredAddresses: currentResults.allFilteredAddresses,
  };
  
  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(result, null, 2));
}

async function main() {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  try {
    console.log('   Loading Smarty demo page...');
    await page.goto(SMARTY_DEMO_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(5000);

    const newlyValidated: ValidatedAddress[] = [];
    const stillErrors: ValidatedAddress[] = [];

    for (let i = 0; i < locationsToRetry.length; i++) {
      const location = locationsToRetry[i];
      process.stdout.write(`  [${i + 1}/${locationsToRetry.length}] ${location.address}, ${location.city}, TX ${location.zip}`);

      const result = await validateWithSmarty(page, location);

      if (result.smartyResult.rdi === 'Error') {
        stillErrors.push(result);
        console.log(` - ⚠️ Still Error`);
      } else {
        newlyValidated.push(result);
        if (result.smartyResult.passed) {
          console.log(` - ✅ PASSED (RDI: ${result.smartyResult.rdi}, CMRA: ${result.smartyResult.cmra})`);
        } else {
          console.log(` - ❌ (RDI: ${result.smartyResult.rdi}, CMRA: ${result.smartyResult.cmra})`);
        }
      }

      await sleep(1500);

      // Save every 10
      if ((i + 1) % 10 === 0) {
        const remainingUntested = errorAddresses.slice(i + 1);
        saveResults(newlyValidated, [...stillErrors, ...remainingUntested]);
        console.log(`   💾 Saved progress at ${i + 1}`);
      }
    }

    // Final save
    saveResults(newlyValidated, stillErrors);
    console.log(`\n💾 Results saved to: ${OUTPUT_PATH}`);

    // Summary
    const totalSuccess = successAddresses.length + newlyValidated.length;
    const totalErrors = stillErrors.length;
    const passed = [...successAddresses, ...newlyValidated].filter((v: ValidatedAddress) => v.smartyResult.passed);

    console.log('\n' + '═'.repeat(60));
    console.log('📊 SUMMARY');
    console.log('═'.repeat(60));
    console.log(`   Previously successful: ${successAddresses.length}`);
    console.log(`   Newly validated: ${newlyValidated.length}`);
    console.log(`   Still errors: ${totalErrors}`);
    console.log(`   Total successful: ${totalSuccess}`);
    console.log(`   Passed (Residential + CMRA=N): ${passed.length}`);
    console.log('═'.repeat(60));

    if (passed.length > 0) {
      console.log('\n✅ QUALIFYING ADDRESSES:');
      passed.forEach((addr: ValidatedAddress, i: number) => {
        console.log(`\n${i + 1}. ${addr.name}`);
        console.log(`   Address: ${addr.address}, ${addr.city}, ${addr.state} ${addr.zip}`);
        console.log(`   Price: ${addr.priceText}`);
      });
    }

  } finally {
    await browser.close();
  }
}

main().catch(console.error);


