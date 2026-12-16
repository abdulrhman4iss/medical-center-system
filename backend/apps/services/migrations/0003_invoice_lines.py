import django.core.validators
import django.db.models.deletion
from django.db import migrations, models
MONEY=dict(max_digits=18,decimal_places=2,default=0,validators=[django.core.validators.MinValueValidator(0)])
class Migration(migrations.Migration):
    dependencies=[('services','0002_labgroup_group_type_labtest_price_status_and_more')]
    operations=[
        migrations.AddField(model_name='labrequestitem',name='quantity',field=models.DecimalField(default=1,verbose_name='الكمية',**{k:v for k,v in MONEY.items() if k!='default'})),
        migrations.AddField(model_name='radiologyrequest',name='discount',field=models.DecimalField(verbose_name='الخصم',**MONEY)),
        migrations.AddField(model_name='radiologyrequest',name='net_amount',field=models.DecimalField(verbose_name='الصافي',**MONEY)),
        migrations.CreateModel(name='RadiologyRequestItem',fields=[
            ('id',models.BigAutoField(auto_created=True,primary_key=True,serialize=False,verbose_name='ID')),
            ('created_at',models.DateTimeField(auto_now_add=True)),
            ('updated_at',models.DateTimeField(auto_now=True)),
            ('quantity',models.DecimalField(verbose_name='الكمية',**MONEY)),
            ('price',models.DecimalField(verbose_name='السعر',**MONEY)),
            ('request',models.ForeignKey(on_delete=django.db.models.deletion.CASCADE,related_name='items',to='services.radiologyrequest',verbose_name='طلب الأشعة')),
            ('service',models.ForeignKey(on_delete=django.db.models.deletion.PROTECT,related_name='request_items',to='services.radiologyservice',verbose_name='خدمة الأشعة')),
        ],options={'verbose_name':'بند طلب أشعة','verbose_name_plural':'بنود طلبات الأشعة'}),
    ]
