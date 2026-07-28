const API_URL = "https://script.google.com/macros/s/AKfycbx47wXW2xifHCNGy5_4mkwMn9R8M_Lt11fbSFRl-MQg_82_laB9xzP_vtO0iKoqAqHmUA/exec";

let db;
let currentHeaders = [];
let allData = [];

// 1. تهيئة قاعدة البيانات المحلية IndexedDB
function initDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("SheetPWA_DB", 1);
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains("sheetData")) {
        database.createObjectStore("sheetData", { keyPath: "_rowIndex" });
      }
      if (!database.objectStoreNames.contains("syncQueue")) {
        database.createObjectStore("syncQueue", { autoIncrement: true });
      }
    };
    request.onsuccess = (e) => {
      db = e.target.result;
      resolve();
    };
    request.onerror = (e) => reject(e);
  });
}

// 2. إدارة حالة الشبكة والمزامنة
window.addEventListener('online', updateOnlineStatus);
window.addEventListener('offline', updateOnlineStatus);

async function updateOnlineStatus() {
  const statusDiv = document.getElementById('connectionStatus');
  if (navigator.onLine) {
    statusDiv.textContent = "متصل بالإنترنت";
    statusDiv.className = "status-bar online";
    await syncPendingChanges();
    await fetchSheetData();
  } else {
    statusDiv.textContent = "غير متصل (الوضع أوفلاين)";
    statusDiv.className = "status-bar offline";
    await loadLocalData();
  }
}

// 3. جلب البيانات من شيت جوجل مباشرة
async function fetchSheetData() {
  if (!navigator.onLine) return loadLocalData();

  try {
    const response = await fetch(API_URL);
    const result = await response.json();
    if (result.status === "success") {
      currentHeaders = result.headers;
      allData = result.data;
      
      // حفظ البيانات في IndexedDB
      const tx = db.transaction("sheetData", "readwrite");
      const store = tx.objectStore("sheetData");
      await store.clear();
      allData.forEach(row => store.put(row));
      
      renderFormFields();
      renderTable(allData);
    }
  } catch (err) {
    console.error("خطأ في جلب البيانات:", err);
    await loadLocalData();
  }
}

// 4. تحميل البيانات أوفلاين من IndexedDB
async function loadLocalData() {
  const tx = db.transaction("sheetData", "readonly");
  const store = tx.objectStore("sheetData");
  const request = store.getAll();
  request.onsuccess = () => {
    allData = request.result;
    if (allData.length > 0) {
      currentHeaders = Object.keys(allData[0]).filter(k => k !== '_rowIndex');
      renderFormFields();
      renderTable(allData);
    }
  };
}

// 5. عرض الترويسات والجدول
function renderFormFields() {
  const container = document.getElementById('formFields');
  container.innerHTML = '';
  currentHeaders.forEach(header => {
    const div = document.createElement('div');
    div.innerHTML = `
      <label>${header}</label>
      <input type="text" data-header="${header}" id="field_${header}">
    `;
    container.appendChild(div);
  });
}

function renderTable(data) {
  const headersTr = document.getElementById('tableHeaders');
  const tbody = document.getElementById('tableBody');
  
  headersTr.innerHTML = currentHeaders.map(h => `<th>${h}</th>`).join('') + '<th>إجراء</th>';
  tbody.innerHTML = '';

  data.forEach(row => {
    const tr = document.createElement('tr');
    let cellsHTML = currentHeaders.map(h => `<td>${row[h] || ''}</td>`).join('');
    cellsHTML += `<td><button class="btn-edit" onclick="editRow(${row._rowIndex})">تعديل</button></td>`;
    tr.innerHTML = cellsHTML;
    tbody.appendChild(tr);
  });
}

// 6. حفظ التعديلات أوفلاين / أونلاين
document.getElementById('dataForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const rowIndex = document.getElementById('rowIndex').value;
  const rowData = {};
  
  currentHeaders.forEach(h => {
    rowData[h] = document.getElementById(`field_${h}`).value;
  });

  const action = rowIndex ? "UPDATE" : "ADD";
  const payload = {
    action: action,
    rowIndex: rowIndex ? parseInt(rowIndex) : null,
    data: rowData
  };

  // تعديل محلي فوري للشاشة
  if (rowIndex) {
    rowData._rowIndex = parseInt(rowIndex);
    const tx = db.transaction("sheetData", "readwrite");
    tx.objectStore("sheetData").put(rowData);
  }

  if (navigator.onLine) {
    await sendToGoogleSheets(payload);
    await fetchSheetData();
  } else {
    // إضافة للانتظار المزامنة وقت الاتصال
    const tx = db.transaction("syncQueue", "readwrite");
    tx.objectStore("syncQueue").add(payload);
    document.getElementById('syncStatus').style.display = 'block';
    alert("تم حفظ التعديل أوفلاين، وسيتم مزامنته مع الشيت فور الاتصال بالإنترنت.");
    await loadLocalData();
  }

  resetForm();
});

// 7. إرسال الأوامر المباشرة لـ Google Sheets API
async function sendToGoogleSheets(payload) {
  await fetch(API_URL, {
    method: "POST",
    mode: "no-cors", // للتعامل مع قيود CORS لـ Apps Script
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
}

// 8. المزامنة التلقائية عند العودة للإنترنت
async function syncPendingChanges() {
  const tx = db.transaction("syncQueue", "readonly");
  const store = tx.objectStore("syncQueue");
  const request = store.getAll();

  request.onsuccess = async () => {
    const queue = request.result;
    if (queue.length > 0) {
      document.getElementById('syncStatus').style.display = 'block';
      for (const item of queue) {
        await sendToGoogleSheets(item);
      }
      const clearTx = db.transaction("syncQueue", "readwrite");
      await clearTx.objectStore("syncQueue").clear();
      document.getElementById('syncStatus').style.display = 'none';
    }
  };
}

// 9. وظائف سريعة للنموذج والبحث
window.editRow = function(rowIndex) {
  const row = allData.find(r => r._rowIndex === rowIndex);
  if (!row) return;
  document.getElementById('rowIndex').value = rowIndex;
  currentHeaders.forEach(h => {
    const input = document.getElementById(`field_${h}`);
    if (input) input.value = row[h] || '';
  });
  document.getElementById('saveBtn').textContent = "تحديث البيانات";
  document.getElementById('cancelBtn').style.display = "block";
};

document.getElementById('cancelBtn').addEventListener('click', resetForm);

function resetForm() {
  document.getElementById('rowIndex').value = '';
  document.getElementById('dataForm').reset();
  document.getElementById('saveBtn').textContent = "حفظ البيانات";
  document.getElementById('cancelBtn').style.display = "none";
}

document.getElementById('searchInput').addEventListener('input', (e) => {
  const q = e.target.value.toLowerCase();
  const filtered = allData.filter(row => 
    Object.values(row).some(v => String(v).toLowerCase().includes(q))
  );
  renderTable(filtered);
});

// 10. تسجيل الـ Service Worker والأيقونات
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
}

// تشغيل عند فتح التطبيق
initDB().then(() => {
  updateOnlineStatus();
});